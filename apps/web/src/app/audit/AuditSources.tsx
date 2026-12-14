import Link from 'next/link';
import {useIdentity} from '@/components/IdentityProvider';
import {canAccessRoute} from '@/lib/permissions';

const sources = {tx:'交易台账', logs:'安全日志', batches:'锚定批次'} as const;
export type AuditSource = keyof typeof sources;

export function AuditSources({active, onSelect}: {
  active: AuditSource | 'investigation';
  onSelect?: (source: AuditSource) => void;
}) {
  const {actor} = useIdentity();
  return <div className="work-views" role="group" aria-label="取证来源">
    {canAccessRoute(actor, '/audit') && (Object.keys(sources) as AuditSource[]).map(source =>
      onSelect ? <button key={source} type="button" aria-pressed={active === source}
        onClick={() => onSelect(source)}>{sources[source]}</button>
        : <Link key={source} href={'/audit?source='+source}>{sources[source]}</Link>)}
    {canAccessRoute(actor, '/investigation-audit') &&
      <Link href="/investigation-audit" aria-current={active === 'investigation' ? 'page' : undefined}>调查记录</Link>}
  </div>;
}
