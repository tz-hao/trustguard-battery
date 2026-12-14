'use client';
import { useEffect, useState, useRef } from 'react';
import { MapPin, ShieldAlert } from 'lucide-react';
import { PagedRecords } from './Visuals';
import { formatDateTime } from '@/lib/types';
import { scanRequestId } from '@/lib/scan-request-id';

interface Observation {
  site: string;
  observedAt: string;
  previousSite: string | null;
  previousAt: string | null;
}

export function ScanObservations({ code, canRecord, active = true, onDenied }: {
  code: string; canRecord: boolean; active?: boolean; onDenied: (scope: 'read' | 'record') => void;
}) {
  const [rows, setRows] = useState<Observation[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    fetch(`/api/bff/scans?code=${encodeURIComponent(code)}`, { signal: controller.signal, cache: 'no-store' })
      .then(async res => {
        if (controller.signal.aborted) return;
        if (res.status === 403) return onDenied('read');
        if (!res.ok) throw new Error('站点记录暂不可用');
        const list = await res.json();
        if (!controller.signal.aborted) setRows(list);
      })
      .catch(e => {
        if (!controller.signal.aborted) setMessage(e.message);
      });
    return () => controller.abort();
  }, [code, refresh, active, onDenied]);

  async function record() {
    setBusy(true);
    try {
      pending.current ||= scanRequestId();
      const res = await fetch('/api/bff/scans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, requestId: pending.current }),
      });
      if (res.status === 403) {
        onDenied('record');
        setMessage('本站登记权限已变更。');
        return;
      }
      if (!res.ok) throw new Error('记录未确认，可重试');
      const row: Observation = await res.json();
      setMessage(row.previousSite ? `异地冲突预警：${row.previousSite} → ${row.site}` : '本站扫码记录已保存');
      pending.current = '';
      setRefresh(n => n + 1);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '站点登记失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="subtle-surface space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-ink">
            <MapPin className="h-4 w-4 text-teal" />
            <span>标签扫码记录</span>
          </h2>
          <p className="mt-0.5 text-ink-secondary">
            {canRecord && '确认在本站见到此标签后登记。'}10 分钟内跨站出现同码会提示复核。
          </p>
        </div>
        {canRecord && <button
          type="button"
          disabled={busy}
          className="work-primary"
          onClick={record}
        >
          登记本站扫码
        </button>}
      </div>

      {message && (
        <p
          role="status"
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
            message.includes('冲突')
              ? 'border-danger/35 bg-danger/10 text-danger'
              : 'border-line bg-subtle/80 text-ink'
          }`}
        >
          {message.includes('冲突') && <ShieldAlert className="h-4 w-4 shrink-0" />}
          {message}
        </p>
      )}

      {rows.length > 0 && (
        <div className="space-y-1.5">
          <PagedRecords items={rows} label="扫码记录分页">{(page, start) => page.map((r, i) => (
            <p
              key={start + i}
              className={`subtle-surface flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs ${
                r.previousSite ? 'border-danger/30 bg-danger/5 text-danger' : 'text-ink'
              }`}
            >
              <span className="mono">{formatDateTime(r.observedAt)} · {r.site}</span>
              <span className="font-semibold">
                {r.previousSite ? `异地冲突（${r.previousSite}，${formatDateTime(r.previousAt)}）` : '已登记'}
              </span>
            </p>
          ))}</PagedRecords>
        </div>
      )}
    </section>
  );
}
