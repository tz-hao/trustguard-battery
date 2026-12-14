import 'server-only';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {packCaseEvents,withCases} from './event-case-store';
import {getRuntimeDir} from './api-client';
import {isBatteryLookupCode} from '../dossier';
import type {PlatformEvent} from '../platform-events';
import type {PackJourneyRecord} from '@/app/manage/PackJourney';

export function managementFile(name:'archive'|'cases') {
  const port=new URL(process.env.TRUSTGUARD_API_BASE_URL??'https://localhost:13000/api/v1').port || '443';
  return path.join(getRuntimeDir(),'platform-'+name+'-'+port+'.sqlite');
}
export function withArchive<T>(read:(db:DatabaseSync)=>T):T {
  const db=new DatabaseSync(managementFile('archive'),{readOnly:true});
  try {
    db.exec('PRAGMA busy_timeout=3000; BEGIN');
    const stamp=db.prepare('SELECT at FROM published WHERE id=1').get()?.at;
    const age=Date.now()-Date.parse(String(stamp));
    if(!Number.isFinite(age) || age<0 || age>=90000) throw new Error('ARCHIVE_UNAVAILABLE');
    return read(db);
  } finally {db.close();}
}
export function archivedEvent(db:DatabaseSync,id:string):PlatformEvent|null {
  const row=db.prepare('SELECT body FROM events WHERE id=?').get(id);
  return row ? JSON.parse(String(row.body)) as PlatformEvent : null;
}
export function linkedPacks(db:DatabaseSync,eventId:string):{id:string;code:string;matchingTx:string|null}[] {
  return db.prepare(`SELECT p.id,p.code, t.tx AS matchingTx FROM events e JOIN packs p ON p.id=e.pack_ref
    LEFT JOIN pack_transactions t ON t.pack=p.id AND t.tx=e.tx WHERE e.id=?
    UNION SELECT p.id,p.code,t.tx FROM events e JOIN pack_transactions t ON t.tx=e.tx JOIN packs p ON p.id=t.pack
    WHERE e.id=? ORDER BY code`).all(eventId,eventId) as {id:string;code:string;matchingTx:string|null}[];
}
// Existing cases follow their recorded participants, including legacy assignments.
export function eventVisibility(org:string) {
  const file=managementFile('cases');
  const owners=new Map<string,boolean>();
  if(existsSync(file)) withCases(file,db=>{
    for(const row of db.prepare('SELECT id, owner, reviewer FROM cases').all()) {
      owners.set(String(row.id),row.owner===org || row.reviewer===org);
    }
  });
  return (event:PlatformEvent)=>owners.get(event.id)??(event.org===org || event.org===null);
}
export function historicalEvent(id:string,org:string) {
  const visible=eventVisibility(org);
  try {
    const event=withArchive(db=>archivedEvent(db,id));
    if(event) return visible(event)?event:null;
  } catch { /* A case retains its source if the disposable index is offline. */ }
  const file=managementFile('cases');
  if(!existsSync(file)) return null;
  return withCases(file,db=>{
    const row=db.prepare('SELECT source FROM cases WHERE id=?').get(id);
    const source=row?JSON.parse(String(row.source)) as PlatformEvent:null;
    return source && visible(source)?source:null;
  });
}
export type JourneyLookup={pack:PackJourneyRecord|null; events:PlatformEvent[]; unavailable?:boolean};
export function lookupJourney(value:string, byCode:boolean,org:string):JourneyLookup {
  if(byCode ? !isBatteryLookupCode(value) : !/^[A-Za-z0-9_.:-]{1,120}$/.test(value)) return {pack:null,events:[]};
  const key=byCode ? value.trim().toUpperCase() : value;
  try {return withArchive(db=>{
    const row=db.prepare(byCode?'SELECT body FROM packs WHERE code=?':'SELECT body FROM packs WHERE id=?').get(key);
    if(!row) return {pack:null,events:[]};
    const pack=JSON.parse(String(row.body)) as PackJourneyRecord;
    const events=db.prepare(`SELECT body FROM events WHERE pack_ref=? OR tx IN
      (SELECT tx FROM pack_transactions WHERE pack=?) ORDER BY at DESC,id`).all(pack.id,pack.id)
      .map(r=>JSON.parse(String(r.body)) as PlatformEvent);
    const file=managementFile('cases');
    if(existsSync(file)) {
      const recorded=withCases(file,db=>packCaseEvents(db,pack.id));
      const ids=new Set(events.map(event=>event.id));
      events.push(...recorded.filter(event=>!ids.has(event.id)));
      events.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
    }
    return {pack,events:events.filter(eventVisibility(org))};
  });} catch {return {pack:null,events:[],unavailable:true};}
}
