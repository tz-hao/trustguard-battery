'use client';

import Image from 'next/image';
import {Fragment,useState,useSyncExternalStore,type CSSProperties} from 'react';
import {Building2,ChevronRight,Network} from 'lucide-react';

type DirectoryOrg={id:string;name:string;logo?:string;description?:string;roles:{id:string;name:string;summary:string}[]};
const smallScreen='(max-width: 800px)';
function watchWidth(listener:()=>void) {
  const media=window.matchMedia(smallScreen);
  media.addEventListener('change',listener);
  return ()=>media.removeEventListener('change',listener);
}

export function OrganizationDirectory({orgs}:{orgs:DirectoryOrg[]}) {
  const compact=useSyncExternalStore(watchWidth,()=>window.matchMedia(smallScreen).matches,()=>false);
  const [selected,setSelected]=useState(orgs[0]?.id);
  const [folded,setFolded]=useState(false);
  const current=compact && folded ? undefined : selected;
  return <section id="organization-directory" aria-labelledby="directory-heading" className="card-surface mg-panel mg-directory">
    <div className="mg-section-title"><h2 id="directory-heading"><Network size={18}/>联盟机构与岗位</h2><span>{orgs.length} 家机构</span></div>
    {orgs.length===0 ? <p role="status">暂无已登记的机构。</p> :
      <div className="directory-layout" style={{'--directory-count':orgs.length} as CSSProperties}>
        {orgs.map((org,index)=><Fragment key={org.id}>
          <button id={'choose-'+org.id} aria-controls={'roles-'+org.id} aria-expanded={current===org.id}
            type="button" className="directory-choice" style={{'--directory-row':index+1} as CSSProperties} onClick={()=>{
              setFolded(compact && current===org.id);setSelected(org.id);
            }}>
            {org.logo?<Image src={'/visuals/org-'+org.logo+'.webp'} alt="" width={44} height={44}/>:<Building2 size={26}/>}
            <span><strong>{org.name}</strong><small>{index===0?'本企业 · ':''}{org.roles.length} 个工作台岗位</small></span><ChevronRight size={17}/>
          </button>
          <div id={'roles-'+org.id} role="region" aria-labelledby={'heading-'+org.id} hidden={current!==org.id} className="directory-profile">
            <header><h3 id={'heading-'+org.id}>{org.name}</h3>{org.description && <p>{org.description}</p>}</header>
            <table><caption className="sr-only">{org.name}工作台岗位</caption>
              <thead><tr><th scope="col">岗位</th><th scope="col">职责</th><th scope="col">岗位编号</th></tr></thead>
              <tbody>{org.roles.map(role=><tr key={role.id}><th scope="row">{role.name}</th>
                <td className="directory-duty">{role.summary}</td><td className="directory-id"><code>{role.id}</code></td></tr>)}</tbody>
            </table>
            {org.roles.length===0 && <p>暂无已登记的工作台岗位。</p>}
          </div>
        </Fragment>)}
      </div>}
  </section>;
}
