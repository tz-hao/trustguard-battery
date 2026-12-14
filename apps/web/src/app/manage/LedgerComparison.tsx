import type {CSSProperties} from 'react';
import {Equal, Fingerprint, Hourglass, GitCompareArrows} from 'lucide-react';

export type LedgerReading = {before: string; after: string; at?: string};

function DigestStrip({title, digest, compared}: {title: string; digest?: string; compared?: string}) {
  const hex = digest && /^[a-f0-9]{64}$/i.test(digest) ? digest : '';
  return <div className="lab-digest"><span>{title}</span>
    <div className="lab-bars" aria-hidden="true">{Array.from({length:32}, (_, i) => {
      const byte = hex ? parseInt(hex.slice(2*i, 2*i+2), 16) : 0;
      const changed = compared ? hex.slice(2*i,2*i+2).toLowerCase() !== compared.slice(2*i,2*i+2).toLowerCase() : false;
      return <i key={i} data-changed={changed} style={hex ? {'--byte':i, height:(16+byte*0.32)+'%', opacity:0.55+byte/570} as CSSProperties : undefined}/>;
    })}</div><code>{hex ? hex.slice(0,8)+'…'+hex.slice(-8) : '尚无摘要'}</code></div>;
}

export function LedgerComparison({reading, source, busy}: {
  reading?: LedgerReading; source: string; busy: boolean;
}) {
  const timestamp = reading?.at ? Date.parse(reading.at) : NaN;
  const paired = reading && [reading.before,reading.after].every(v => /^[a-f0-9]{64}$/i.test(v));
  const matchingBytes = paired ? Array.from({length:32}, (_,i)=>
    reading.before.slice(2*i,2*i+2).toLowerCase() === reading.after.slice(2*i,2*i+2).toLowerCase()).filter(Boolean).length : null;
  const equal = matchingBytes === 32;
  const differences = paired && !equal ? Array.from({length:32}, (_,i) =>
    reading.before.slice(i*2,i*2+2).toLowerCase() !== reading.after.slice(i*2,i*2+2).toLowerCase() ? i+1 : null
  ).filter(Boolean) : [];
  const status = busy ? '正在核验' : !paired ? '缺少比对数据' : equal ? '摘要一致' : '摘要有变化';
  const Icon = busy ? Hourglass : !paired ? Fingerprint : equal ? Equal : GitCompareArrows;
  return <figure className="lab-comparison" data-busy={busy} data-tone={paired && !equal ? 'warn' : paired ? 'verified' : 'idle'}>
    <figcaption><strong>账本完整性比对</strong><span>{source}</span></figcaption>
    <div className="lab-instrument">
      <DigestStrip title="核验前" digest={reading?.before}/>
      <div className="lab-decision" role="status"><span><Icon size={25} aria-hidden="true"/></span><strong>{status}</strong></div>
      <DigestStrip title="核验后" digest={reading?.after} compared={paired ? reading.before : undefined}/>
    </div>
    <footer><span>SHA-256{matchingBytes!==null && ` · ${matchingBytes} / 32 字节一致`}</span>{Number.isFinite(timestamp) && <time dateTime={reading?.at}>{new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(timestamp)} · 北京时间</time>}</footer>
    {differences.length > 0 && <p className="lab-warning">差异字节位置（从 1 开始） · {differences.join("、")}</p>}
  </figure>;
}
