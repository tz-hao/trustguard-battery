import {shortHash, type HandoffObjectDigests} from '@/lib/types';

export function HandoffReadbacks({ id, state, digests }: {
  id: string; state: string; digests: HandoffObjectDigests;
}) {
  const rows = [['交接单', digests.transfer], ['电池包', digests.pack]] as const;
  return <div className="lab-handoff">
    <p>交接单 <code>{id}</code> · {state}</p>
    <div>{rows.map(([name, values]) => {
      const complete = [values.before, values.after].every(hash => /^[a-f0-9]{64}$/i.test(hash));
      const equal = complete && values.before.toLowerCase() === values.after.toLowerCase();
      return <details className="work-disclosure" key={name}>
        <summary>
          <strong>{name}</strong>
          <span data-equal={equal}>{!complete ? '缺少摘要' : equal ? '摘要一致' : '摘要有变化'}</span>
          <code>{equal ? shortHash(values.before) : '查看明细'}</code>
        </summary>
        <dl>
          <div><dt>核验前</dt><dd><code>{values.before || '—'}</code></dd></div>
          <div><dt>核验后</dt><dd><code>{values.after || '—'}</code></dd></div>
        </dl>
      </details>;
    })}</div>
  </div>;
}
