'use client';

import {useRouter} from 'next/navigation';
import {useTransition} from 'react';
import {Search} from 'lucide-react';
import {batteryLookupPattern} from '@/lib/dossier';

export function PackCodeSearch({initial=''}:{initial?:string}) {
  const router=useRouter();
  const [pending,startTransition]=useTransition();
  return <form className="case-code-search" action="/pack-journey#pack-journey" onSubmit={event=>{
    event.preventDefault();
    const value=String(new FormData(event.currentTarget).get('code')??'').trim().toUpperCase();
    startTransition(()=>router.push('/pack-journey?code='+encodeURIComponent(value), {scroll: false}));
  }}>
    <label><span>完整电池码</span><input type="search" name="code" required pattern={`\\s*${batteryLookupPattern}\\s*`}
      title="输入 24 位电池码，梯次码需在原码后加 T 和 1 至 6 位字母或数字"
      defaultValue={initial} placeholder="输入原电池码或梯次码" autoCapitalize="characters" spellCheck={false}/></label>
    <button type="submit" className="work-primary" disabled={pending}><Search size={16}/><span>{pending?'查询中…':'按码查询'}</span></button>
  </form>;
}
