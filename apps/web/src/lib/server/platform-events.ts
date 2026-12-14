import 'server-only';
import {cookies} from 'next/headers';
import {SESSION_COOKIE} from './demo-sessions';
import {sessionIdentity} from './session';
import {eventVisibility,withArchive} from './platform-archive';
import type {PlatformEvent,PlatformFeed} from '../platform-events';

export async function readPlatformEvents(scope:'events'|'risk'='events') {
  const actor=sessionIdentity((await cookies()).get(SESSION_COOKIE)?.value);
  if(actor?.workspace!=='management' || actor.role!=='admin' || actor.taskAsset) return {status:403,feed:null} as const;
  try {
    const visible=eventVisibility(actor.mspId);
    const feed=withArchive(db=>{
      const updatedAt=String(db.prepare('SELECT at FROM published WHERE id=1').get()?.at);
      const counts=new Map<string,number>();
      const events:PlatformEvent[]=[];
      for(const row of db.prepare('SELECT body FROM events ORDER BY at DESC,id').iterate()) {
        const event=JSON.parse(String(row.body)) as PlatformEvent;
        if(scope==='risk' && event.kind!=='risk') continue;
        const count=counts.get(event.kind)??0;
        if(count>=60 || !visible(event)) continue;
        counts.set(event.kind,count+1);
        events.push(event);
      }
      return {version:1,updatedAt,events} satisfies PlatformFeed;
    });
    return {status:200,feed} as const;
  }catch {return {status:503,feed:null} as const;}
}
