import { useEffect, useRef, useState } from 'react';
import type { CommandResultState } from '@/components/Badges';
import { useIdentity } from '@/components/IdentityProvider';
import { settle } from './pending-receipts';
import { checkReceipt } from './commands';

interface FollowUp<T> {
  visible?: (data: T) => boolean;
  onVerified?: (receipt: CommandResultState) => void | Promise<void>;
  nextHref?: string;
  nextLabel?: string;
}

// Keep the receipt and read-back checks, never a replayable POST or its payload.
export function useCommandReceipt<T>({ data, scope, load, unavailable, restored }: {
  data?: T | null;
  scope?: string;
  load?: () => void | Promise<void>;
  unavailable: boolean;
  restored?: { requestId: string; observed: boolean; title: string };
}) {
  const { actor } = useIdentity();
  const [stored, setStored] = useState<(FollowUp<T> & {
    result: CommandResultState; scope?: string; refreshed?: boolean;
  }) | null>(restored ? {
    scope,
    result: { ok: false, needsReview: true, requestId: restored.requestId,
      title: restored.title },
  } : null);
  const last = stored?.scope === scope ? stored : null;
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, [scope]);
  const [action, setAction] = useState<'send' | 'check' | null>(null);
  const running = useRef(false);
  const result = last?.result;
  const busy = action !== null;
  const waiting = !!(result?.ok && last?.visible && (!data || !last.visible(data)));
  const blocked = busy || unavailable || waiting || !!result?.needsReview;

  async function run(read: () => Promise<CommandResultState>, follow: FollowUp<T>, checking: boolean) {
    if (running.current || (!checking && blocked)) return;
    const started = generation.current;
    running.current = true;
    setAction(checking ? 'check' : 'send');
    if (!checking) setStored(null);
    try {
      const reply = await read();
      if (started !== generation.current) return;
      const next = checking && reply.needsReview ? { ...result, ...reply } : reply;
      setStored({ ...follow, scope, result: next });
      if (next.ok) {
        if (follow.onVerified) await follow.onVerified(next);
        else await load?.();
      }
      return next;
    } finally {
      running.current = false;
      setAction(null);
    }
  }

  function refresh() {
    if (running.current) return;
    setStored(prev => prev?.scope === scope && prev?.result.needsReview ? { ...prev, refreshed: true } : prev);
    return load?.();
  }

  const id = result?.requestId;
  const check = result?.needsReview && id && last
    ? () => run(() => checkReceipt(id, actor?.receiptScope), last, true) : undefined;
  // Manual acknowledgement never unlocks a known pending ledger stage.
  const reviewed = load ? last?.refreshed : !restored?.observed && (result?.errorCode === 'NOT_FOUND' || result?.reportStored);
  const canClose = !busy && !waiting && (!result?.needsReview || (reviewed && !unavailable && !result.stage));
  return {
    busy, blocked, waiting, refresh, refreshed: !!last?.refreshed,
    submit: (send: () => Promise<CommandResultState>, follow: FollowUp<T> = {}) => run(send, follow, false),
    show: (result: CommandResultState | null) => setStored(result ? {scope, result} : null),
    banner: {
      result: result && last ? { ...result, nextHref: last.nextHref, nextLabel: last.nextLabel } : null,
      checking: action === 'check',
      onCheck: check,
      onClose: canClose ? () => {
        if (result?.needsReview && id) settle(actor?.receiptScope, id);
        setStored(null);
      } : undefined,
      hint: restored && result?.ok ? '请回到原业务页刷新记录，无需再次提交。'
        : waiting ? '账本已核验，列表尚未同步，请刷新列表核对。'
        : result?.needsReview && reviewed && !result.stage ? '请先核对业务记录，查不到回执不代表提交失败。'
        : load && result?.needsReview && !result.stage && !last?.refreshed ? '也可刷新列表后核对业务记录。' : undefined,
    },
  };
}
