'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowRight, ArrowUpRight, LockKeyhole, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useIdentity } from '@/components/IdentityProvider';
import { ORG_PROFILES, type OrganizationMSP } from '@/lib/types';
import { ADMIN_NAMES, AUDITOR_NAMES, BUSINESS_ROLES, canAccessRoute, getDefaultRouteForActor, getRoleSummaryForIdentity } from '@/lib/permissions';

import './login.css';

const features = ['数字身份', '谱系追溯', '质量检测', '联合审批', '退役回收'];

export function WorkspaceLogin({adminOrgs,reviewOrgs}: {adminOrgs: OrganizationMSP[]; reviewOrgs: OrganizationMSP[]}) {
  const {actor, identities, authenticated, loading, switching, switchActor, logout}=useIdentity();
  const router=useRouter();
  const dialog=useRef<HTMLDialogElement>(null);
  const [index,setIndex]=useState(0);
  const {mspId:msp,loginTitle:title}=ORG_PROFILES[index];
  const canManage = adminOrgs.includes(msp);
  const canReview = reviewOrgs.includes(msp);
  const [pendingRole, setPendingRole] = useState<string | null>(null);
  const [error,setError]=useState('');
  const [management,setManagement]=useState<'admin' | 'auditor' | null>(null);
  const reviewing = management === 'auditor';
  const [password,setPassword]=useState('');
  const [checking,setChecking]=useState(false);
  async function checkPassword(){
    if (!password || checking || !management) return;
    const actorName = reviewing ? AUDITOR_NAMES[msp] : ADMIN_NAMES[msp];
    setChecking(true);setError('');
    try{
      const res=await fetch('/api/bff/management-session',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({intent:'login',actorName,organization:msp,password}),signal:AbortSignal.timeout(15000)});
      const data=await res.json();
      if (!res.ok || data.actor?.name !== actorName || data.actor?.mspId !== msp ||
          data.actor.workspace !== 'management' || data.actor.role !== management) {
        setError(res.status === 429 ? '验证过于频繁，请稍后再试。'
          : data.code === 'ADMIN_NOT_CONFIGURED' ? '服务端尚未配置管理员密码。'
          : data.code === 'ADMIN_PASSWORD_REQUIRED' ? '管理密码错误，请重新输入。'
          : data.code === 'REVIEW_PASSWORD_REQUIRED' ? '复核密码错误，请重新输入。'
          : data.code === 'SESSION_SCOPE_CHANGED' ? '请先退出当前企业会话。'
          : '登录未完成，请核对企业和岗位后重试。');
        return;
      }
      if(typeof BroadcastChannel!=='undefined'){const bus=new BroadcastChannel('tg-session-change');bus.postMessage('changed');bus.close();}
      window.location.replace(getDefaultRouteForActor(data.actor));
    }catch{setError('未能确认登录结果，请检查本地服务连接后重试。');}
    finally{setPassword('');setChecking(false);}
  }
  function chooseManagement(role: 'admin' | 'auditor' | null) {
    setPassword('');setError('');setManagement(role);
    if (!role && management) requestAnimationFrame(()=>dialog.current?.querySelector<HTMLButtonElement>('.admin-role')?.focus());
  }
  const mismatch=authenticated && actor?.workspace!=='business';
  const roles=Object.keys(BUSINESS_ROLES).flatMap(name=>{const identity=identities.find(i=>i.name===name && i.mspId===msp);
      return identity?[{name,label:BUSINESS_ROLES[name],summary:getRoleSummaryForIdentity(identity)}]:[];});
  useEffect(()=>{if(mismatch) dialog.current?.close();},[mismatch]);
  function open(i:number) {
    const owned=ORG_PROFILES.findIndex(o=>o.mspId===actor?.mspId);
    setIndex(authenticated && owned>=0?owned:i);setError('');dialog.current?.showModal();
    requestAnimationFrame(()=>{
      dialog.current?.scrollTo(0,0);
      dialog.current?.querySelector<HTMLButtonElement>('[data-login-role]')?.focus({preventScroll:true});
    });
  }
  async function enter(name:string) {
    try {
      const selected=identities.find(i=>i.name===name);
      if (!selected) return;
      setPendingRole(name);
      await switchActor(name);
      const requested=new URLSearchParams(location.search).get('redirect') || '';
      const next=new URL(requested || '/',location.origin);
      const path=requested && next.origin===location.origin && canAccessRoute(selected,next.pathname)?next.pathname+next.search:getDefaultRouteForActor(selected);
      dialog.current?.close();router.replace(path);
    }catch{setError('岗位登录未完成，请核对当前企业与工作台。');}finally{setPendingRole(null);setPassword('');}
  }
  return <div className="workspace-login">
    <header>
      <div className="brand"><Image unoptimized width={42} height={42} src="/brand/logo-mark.png" alt="" />
        <span id="login-brand">智权链 · 锂安溯<small lang="en">TrustGuard Battery</small></span>
      </div>
      <ul className="features" aria-label="业务功能">{features.map(label => <li key={label}>{label}</li>)}</ul>
    </header>
    <main>
      <section className="hero" aria-labelledby="platform-title">
        <Image unoptimized preload className="industry-image" src="/visuals/suining-battery-hall.webp" width={2172} height={724}
          alt="以遂宁锂电产业为灵感创作的装配车间全景，前景为待装配的动力电池包" />
        <div className="hero-copy">
          <h1 id="platform-title" aria-labelledby="login-brand platform-title">动力电池<br /><span>全生命周期溯源</span></h1>
          <p>用一个电池编码，查清电芯来自哪一批、装进了哪个模组，以及由谁检测、交接和回收。</p>
          {authenticated && (!actor || mismatch) && <div className="actions">
            {actor && <a className="btn" href={getDefaultRouteForActor(actor)}>返回企业工作台 <ArrowRight /></a>}
            <button className="btn" onClick={()=>void logout()}>退出当前会话后重新选择</button>
          </div>}
        </div>

      </section>
      <section className="alliance" id="alliance" aria-label="企业工作台入口">
        <div className="alliance-inner">
          <div className="org-list">{ORG_PROFILES.map(({mspId,logo:id,loginTitle:label,loginSummary:summary},i)=>
            <button type="button" key={id} disabled={loading || mismatch || (authenticated && actor?.mspId!==mspId)}
              onClick={()=>{chooseManagement(null);open(i);}}>
              <Image unoptimized width={64} height={64} src={`/visuals/org-${id}.webp`} alt="" />
              <span><strong>{label}</strong><small>{summary}</small></span><ArrowUpRight aria-hidden="true" />
            </button>
          )}</div>
        </div>
      </section>
    </main>
    <dialog ref={dialog} className={management?'admin-login':undefined} onCancel={e=>{if(checking || switching)e.preventDefault();}} onClose={()=>{setPassword('');setError('');}} onKeyDown={e=>{
      if(e.key!=='Tab')return;
      const buttons=e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled),input:not(:disabled)');
      const first=buttons[0],last=buttons[buttons.length-1];
      if(e.shiftKey && document.activeElement===first){e.preventDefault();last?.focus();}
      if(!e.shiftKey && document.activeElement===last){e.preventDefault();first?.focus();}
    }} aria-labelledby="identity-title"><div className="head"><h2 id="identity-title">{reviewing ? '独立复核员' : management ? '企业管理员' : '选择企业与岗位'}</h2><div className="dialog-actions">
      {management && <button type="button" className="mode-switch" disabled={checking} onClick={()=>chooseManagement(null)}>返回岗位</button>}
      <button type="button" className="close" disabled={checking || switching} aria-label="关闭" onClick={()=>dialog.current?.close()}><X size={21} aria-hidden="true"/></button></div></div>
       {management ? <form key={management} className="admin-form" onSubmit={e=>{e.preventDefault();void checkPassword();}}>
        <strong>{title}</strong>
        <label>{reviewing ? '本企业复核密码' : '管理员密码'}<input autoFocus required type="password" autoComplete="off" maxLength={1024} value={password} disabled={checking} onChange={e=>setPassword(e.target.value)}/></label>
        <button type="submit" className="btn" disabled={checking || !password}>{checking ? '正在验证…' : reviewing ? '进入独立复核' : '进入企业工作台'}</button>
        {error && <p role="alert">{error}</p>}
        {canManage && canReview && <button className="mode-switch" type="button" disabled={checking}
          onClick={()=>chooseManagement(reviewing ? 'admin' : 'auditor')}>
          {reviewing ? '返回管理员登录' : '独立复核登录'}
        </button>}
      </form> : <div className="picker">
        {!authenticated && <div className="cards" role="group" aria-label="选择所属企业" data-selected={index}>
          {ORG_PROFILES.map(({logo,loginTitle},i)=>
            <button type="button" key={logo} className="card" disabled={switching} aria-pressed={i===index}
              onClick={()=>{setIndex(i);setError('');}}>
              <Image unoptimized width={48} height={48} src={'/visuals/org-'+logo+'.webp'} alt=""/>
              <b>{loginTitle}</b>
            </button>)}
        </div>}
        <section key={msp} className="right" aria-labelledby="roles-title">
          <h3 id="roles-title" className="sr-only" aria-live="polite">{title} · {roles.length} 个业务岗位</h3>
          <div className="roles">
            {roles.map(r=>
              <button className="role" type="button" data-login-role key={r.name}
                aria-busy={pendingRole===r.name} disabled={switching} onClick={()=>void enter(r.name)}>
                <span><b>{r.label}</b><small>{pendingRole===r.name ? '正在进入工作台…' : r.summary}</small></span>
              </button>)}
            {!authenticated && (canManage || canReview) && <button className="role admin-role" type="button" disabled={switching}
              onClick={()=>chooseManagement(canManage ? 'admin' : 'auditor')}>
              <LockKeyhole size={17} aria-hidden="true"/>
              <span><b>{canManage ? '企业管理员' : '独立复核员'}</b><small>{canReview
                ? canManage ? '企业管理与独立复核登录' : '策略会签、日期更正与审计核对'
                : '企业概况、异常复核与安全治理'}</small></span>
            </button>}
          </div>
          {error && <p role="alert">{error}</p>}
        </section>
      </div>}
    </dialog>
  </div>;
}
