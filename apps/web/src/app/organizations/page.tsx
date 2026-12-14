'use client';

import Link from 'next/link';
import {
  Building2,
  LayoutGrid,
  Route,
  ClipboardCheck,
  Activity,
  ArrowUpRight,
  type LucideIcon,
  FileSearch,
  FlaskConical,
  ScanSearch,
  ChevronDown,
  Shield,
  Users,
} from 'lucide-react';
import { useIdentity } from '@/components/IdentityProvider';
import { ALL_ROUTES, getAllowedRoutes, type RoutePath } from '@/lib/permissions';
import { ORG_PROFILES } from '@/lib/types';

const enterpriseModules: Partial<Record<RoutePath,{icon: LucideIcon; description: string}>> = {
  '/enterprise': {icon:LayoutGrid,description:'查看本企业待办及近期电池记录'},
  '/pack-journey': {icon:Route,description:'按码追溯电池包的参与机构'},
  '/events': {icon:ClipboardCheck,description:'接办异常、补充依据与独立复核'},
  '/risk': {icon:Activity, description:'核对高风险凭证与触发原因'},
  '/policies': {icon:Shield, description:'查看生效策略与会签记录'},
  '/lab': {icon:FlaskConical, description:'查看本机构安全场景和核验回执'},
  '/audit': {icon:FileSearch, description:'对照交易、签名日志与锚定批次'},
  '/investigation-audit': {icon:ScanSearch, description:'追溯本机构的调查任务与证据引用'},
  '/organizations': {icon:Users, description:'核对当前岗位与访问范围'},
};

export default function OrganizationsPage() {
  const {actor, identities} = useIdentity();
  if (actor?.workspace !== 'management') return null;
  const profile = ORG_PROFILES.find(i=>i.mspId === actor.mspId);
  if (!profile) return null;
  const members = identities.filter(i=>i.mspId === actor.mspId);
  return <section className="card-surface org-access" aria-label="本企业岗位权限">
      {members.map(member=>{
        const routes=getAllowedRoutes(member);
        return <details key={member.name}><summary>
          <span><strong>{member.name===actor.name?'当前岗位权限':member.roleLabel}</strong>
            <code>{member.name}</code></span>
          <small>{routes.length} 个可访问模块</small><ChevronDown size={16} aria-hidden="true"/></summary>
          <div><h3>可访问模块</h3><ul>{ALL_ROUTES.filter(route=>routes.includes(route.href)).map(route=>{
            const info = enterpriseModules[route.href];
            const Icon = info?.icon ?? Building2;
            const content = <><Icon size={19} aria-hidden="true"/><span><strong>{route.label}</strong><small>{info?.description ?? route.shortDesc}</small></span></>;
            return <li key={route.href}>{member.name===actor.name && route.href!=='/organizations'
              ? <Link href={route.href}>{content}<ArrowUpRight size={15} aria-hidden="true"/></Link>
              : <div aria-current={route.href==='/organizations'?'page':undefined}>{content}</div>}</li>;
          })}</ul></div>
        </details>;
      })}
  </section>;
}
