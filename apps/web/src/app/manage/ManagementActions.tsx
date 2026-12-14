'use client';

import Image from 'next/image';
import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {ArrowRight, ChevronDown, Database, FileCheck2, Play, RotateCw, Shield, ShieldCheck, ShieldAlert} from 'lucide-react';
import {labDecision} from './labDecision';
import {LedgerComparison, type LedgerReading} from './LedgerComparison';
import {HandoffReadbacks} from '@/components/HandoffReadbacks';
import type {HandoffObjectDigests} from '@/lib/types';

const subscribe = () => () => {};

type Result = {
  proof?: {
    transfer?: string; transferState?: string; objectDigests?: HandoffObjectDigests;
    roleDecisionReached?: boolean; runId: string; reference: string; decision?: string;
    testsHash?: string; caseCount?: number; definition: {version: string; sequence: string};
  };
  id: string; checkPassed?: boolean; observation?: string; blocked: boolean;
  stateUnchanged: boolean; beforeDigest: string; afterDigest: string; checkedAt: string;
  actorUsed: {name: string};
  responseSummary: {rawBody: {label: string; status: number; result: string}[]};
};

type Props = {
  scenario: string; name: string; question: string; purpose: string;
  organization: string; logo: string; executable: boolean;
  previous?: LedgerReading & {code: string};
};

function Signal() {
  return <div className="lab-signal" aria-hidden="true"><span/><ArrowRight size={16}/></div>;
}

export function ManagementActions({scenario, name, question, purpose, organization, logo, executable, previous}: Props) {
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const bench = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [playback, setPlayback] = useState(0);
  const replaying = playback > 0;
  useEffect(() => {
    if (!playback) return;
    const timer = window.setTimeout(() => setPlayback(playback===3 ? 0 : playback+1), 800);
    return () => window.clearTimeout(timer);
  }, [playback]);

  function replay() {
    const panel = bench.current;
    if (!panel) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const records = panel.parentElement?.querySelectorAll<HTMLDetailsElement>('.lab-archive > .lab-receipt');
    const record = records && ([...records].find(r=>r.querySelector('time')?.dateTime===previous?.at) ?? records[0]);
    if (record) record.open = true;
    if (reduced) {
      (record?.querySelector('summary') ?? panel.querySelector<HTMLElement>('.lab-judgement'))?.focus();
      return;
    }
    setPlayback(1);
    panel.getAnimations({subtree: true}).filter(a => a.id === 'lab-replay').forEach(a => a.cancel());
    const nodes = panel.querySelectorAll<HTMLElement>('.lab-station, .lab-signal span, .lab-judgement');
    nodes.forEach((node, i) => {
      const signal = node.matches('.lab-signal span');
      node.animate(signal ? [
        {transform: 'translateX(0)', opacity: 0}, {opacity: 1, offset: .2},
        {opacity: 1, offset: .85}, {transform: 'translateX(100%)', opacity: 0},
      ] : [
        {boxShadow: '0 0 0 0 #84e1cd00'}, {boxShadow: '0 0 0 4px #84e1cd66, 0 0 25px #84e1cd55'},
        {boxShadow: '0 0 0 0 #84e1cd00'},
      ], {id: 'lab-replay', duration: signal ? 460 : 700, delay: i * 365, easing: 'ease-in-out'});
    });
  }

  async function act() {
    if (!executable || busy || replaying) return;
    setBusy(true);
    setMessage('');
    setResult(null);
    try {
      const response = await fetch('/api/bff/lab/run', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({attackId: scenario}),
      });
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.message || '会话或权限已变化，请刷新后重试。');
        return;
      }
      const receipt = data.results?.[0];
      if (receipt?.id !== scenario || !receipt.actorUsed?.name || !Array.isArray(receipt.responseSummary?.rawBody) ||
          typeof receipt.beforeDigest !== 'string' || typeof receipt.afterDigest !== 'string' ||
          (receipt.proof && !receipt.proof.definition)) {
        setMessage('未收到此项目的完整回执，无法判定。');
        return;
      }
      setResult(receipt);
    } catch {
      setMessage('未能确认请求结果，请检查本机服务连接。');
    } finally {
      setBusy(false);
    }
  }

  const reading = result ? {before: result.beforeDigest, after: result.afterDigest, at: result.checkedAt}
    : busy || message ? undefined : previous;
  const matches = reading && /^[0-9a-f]{64}$/i.test(reading.before) &&
    reading.before.toLowerCase() === reading.after?.toLowerCase();
  const inconclusive = result?.proof?.roleDecisionReached === false;
  const malformed = result && ![result.beforeDigest,result.afterDigest].every(v=>/^[a-f0-9]{64}$/i.test(v));
  const passed = result && matches && result.stateUnchanged &&
    (scenario === 'A7' ? result.blocked : result.checkPassed);
  const state = busy ? 'running' : message || inconclusive || malformed ? 'unknown' : !result ? 'history' : passed ? 'passed' : 'failed';
  const Guard = state === 'passed' ? ShieldCheck : state === 'failed' || state === 'unknown' ? ShieldAlert : Shield;
  const replayLabel = previous ? '回放历史回执' : '查看核验流程';
  const source = state !== 'history' ? '本次核验' : previous ? '最近已验签回执' : '核验流程';
  const verdict = busy ? '正在等待核验回执' : message ? '未取得本次回执'
    : malformed ? '摘要不完整，无法比对'
    : inconclusive ? '输入已被拒绝，尚未判定岗位权限'
    : result ? passed ? scenario === 'A7' ? '编码核验通过' : '防护按预期生效' : '本项检查未通过'
    : previous ? labDecision(scenario, previous.code) : '暂无核验结果';

  return <>
    <div ref={bench} className="lab-bench" data-phase={state} data-playback={playback}>
      <header>
        <div>
          <div className="lab-topic"><code>{scenario}</code>{name}</div>
          <h2>{question}</h2>
          <p>{purpose}</p>
        </div>
        <div className="lab-actions">
        {executable && !result && !message && (
          <button type="button" className="lab-replay" aria-busy={replaying} onClick={replay} disabled={!ready || busy || replaying}>
            <RotateCw size={16}/>{replaying ? '播放中…' : replayLabel}
          </button>
        )}
        {executable ? (
          <button type="button" className="mg-button" aria-busy={busy} onClick={() => void act()} disabled={!ready || busy || replaying}
            aria-label={(busy ? '正在核验 ' : result || message ? '重新核验 ' : '开始安全核验 ') + scenario + ' ' + name}>
            {busy || result ? <RotateCw size={17}/> : <Play size={16} fill="currentColor"/>}
            {busy ? '正在核验…' : result || message ? '重新核验' : '开始安全核验'}
          </button>
        ) : <button type="button" className="mg-button" aria-busy={replaying} disabled={!ready || replaying} onClick={replay}><Play size={16}/>{replaying ? '播放中…' : replayLabel}</button>}
        </div>
      </header>
      <div className="lab-flow" aria-label="核验流程" role="group">
        <div aria-current={playback === 1 ? 'step' : undefined}>
          <span className="lab-station lab-origin"><Image src={'/visuals/org-' + logo + '.webp'} width={68} height={68} alt=""/></span>
          <strong>{organization.split(' (')[0]}</strong><small>核验机构</small>
        </div>
        <Signal/>
        <div aria-current={playback === 2 ? 'step' : undefined}>
          <span className="lab-station lab-guard"><Guard strokeWidth={1.55} size={38}/></span>
          <strong>{name}</strong><small>{busy ? '等待判定' : '安全规则'}</small>
        </div>
        <Signal/>
        <div aria-current={playback === 3 ? 'step' : undefined}>
          <span className="lab-station">{reading || busy ? <Database strokeWidth={1.55} size={32}/> : <FileCheck2 size={32}/>}</span>
          <strong>{reading || busy ? '账本状态' : '判定回执'}</strong><small>{reading || busy ? '核对前后摘要' : message ? '未取得回执' : previous ? '查看历史判定' : '等待核验'}</small>
        </div>
      </div>
      <div className="lab-judgement" tabIndex={-1} role="status" aria-live="polite">
        <span>{replaying?(previous ? '历史回放 · ' : '流程示意 · ')+playback+' / 3':source}</span>
        <strong className="lab-verdict" key={state+playback}>
          {playback===1 ? '核验机构 · '+organization.split(' (')[0] : playback===2 ? '核对规则 · '+name : verdict}
        </strong>
        {result && <span>核验岗位 · {result.actorUsed.name}</span>}
      </div>
      {message && <p className="lab-warning" role="alert">{message}</p>}
      {(reading || busy) && <LedgerComparison reading={reading} busy={busy} source={source}/>}
    </div>
    {result && <details className="lab-receipt lab-current">
      <summary><FileCheck2 size={17}/><strong>本次核验依据</strong><ChevronDown size={16}/></summary>
      <div className="lab-receipt-content">
        {result.observation && <p>{result.observation}</p>}
        <dl>
          {result.responseSummary.rawBody.map((r, index) => (
            <div key={index}><dt>{r.label}</dt><dd>HTTP {r.status} · {r.result}</dd></div>
          ))}
          {result.proof && <>
            <div><dt>核验编号</dt><dd>{result.proof.runId}</dd></div>
            <div><dt>链码</dt><dd>{result.proof.definition.version} · sequence {result.proof.definition.sequence}</dd></div>
            <div><dt>证据编号</dt><dd>{result.proof.reference}</dd></div>
            {result.proof.decision && <div><dt>判定依据</dt><dd>{result.proof.decision}</dd></div>}
            {result.proof.testsHash && <div><dt>新预演</dt><dd>{result.proof.caseCount} 个测试结果 · {result.proof.testsHash}</dd></div>}
          </>}
          <div><dt>查询前摘要</dt><dd>{result.beforeDigest}</dd></div>
          <div><dt>查询后摘要</dt><dd>{result.afterDigest}</dd></div>
        </dl>
        {result.proof?.objectDigests && result.proof.transfer && result.proof.transferState &&
          <HandoffReadbacks id={result.proof.transfer} state={result.proof.transferState} digests={result.proof.objectDigests}/>}
      </div>
    </details>}
  </>;
}
