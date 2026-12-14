import {cookies} from 'next/headers';
import {sessionIdentity} from '@/lib/server/session';
import {SESSION_COOKIE} from '@/lib/server/demo-sessions';
import {listPublicIdentities} from '@/lib/server/api-client';
import {ADMIN_NAMES,BUSINESS_ROLES,CORE_IDENTITY_NAMES,getRoleSummaryForIdentity} from '@/lib/permissions';
import { ORG_PROFILES } from '@/lib/types';
import {OrganizationDirectory} from '../manage/OrganizationDirectory';
import '../manage/management.css';
import '../manage/management-surfaces.css';

export default async function OrganizationLayout({children}:{children:React.ReactNode}) {
  const actor=sessionIdentity((await cookies()).get(SESSION_COOKIE)?.value);
  if(actor?.workspace!=='management' || actor.role!=='admin') return children;
  const identities=listPublicIdentities();
  const orgs=ORG_PROFILES.map(profile=>({
    id:profile.mspId,name:profile.shortName,description:profile.tagline,logo:profile.logo,
    roles:identities.filter(i=>i.mspId===profile.mspId &&
      (i.name===ADMIN_NAMES[i.mspId] || CORE_IDENTITY_NAMES.has(i.name))).map(i=>({
        id:i.name,name:i.role==='admin'?'企业管理员':BUSINESS_ROLES[i.name],
        summary:i.role==='admin'?'办理本企业异常、独立复核与策略事项':getRoleSummaryForIdentity(i),
      })),
  }));
  orgs.sort((a,b)=>Number(b.id===actor.mspId)-Number(a.id===actor.mspId));
  return <div className="mg-page">
    <header className="mg-heading">
      <div><h1>组织与权限</h1><p>选择机构查看岗位职责，当前登录身份保持不变。</p></div>
    </header>
    <OrganizationDirectory orgs={orgs}/>
    {children}
  </div>;
}
