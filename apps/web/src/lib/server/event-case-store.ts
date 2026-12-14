import {DatabaseSync} from 'node:sqlite';
import {chmodSync} from 'node:fs';
import {caseResults, permittedCaseActions, type CaseAction, type CaseActor, type CaseEntry, type CaseListItem, type CasePackLink, type CaseRecord, type CaseStage, type EvidenceRef} from '../event-cases';
import type {PlatformEvent} from '../platform-events';

export class CaseError extends Error {
  constructor(readonly status:number, message:string) {super(message);}
}
export interface NewCase {event:PlatformEvent; references:EvidenceRef[]; packs:CasePackLink[]}
export type CaseCommand={action?:unknown; revision?:unknown; owner?:unknown; reviewer?:unknown; note?:unknown; evidence?:unknown; outcome?:unknown};

export function withCases<T>(file:string,run:(db:DatabaseSync)=>T) {
  const db=new DatabaseSync(file);
  try {
    chmodSync(file,0o600);
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS cases(
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, reviewer TEXT NOT NULL CHECK(reviewer<>owner),
        source TEXT NOT NULL, refs TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS case_steps(
        event TEXT NOT NULL REFERENCES cases(id), revision INTEGER NOT NULL, stage TEXT NOT NULL,
        action TEXT NOT NULL, actor TEXT NOT NULL, org TEXT, at TEXT NOT NULL, note TEXT NOT NULL,
        evidence TEXT NOT NULL, outcome TEXT, PRIMARY KEY(event,revision));
      CREATE TABLE IF NOT EXISTS case_packs(
        event TEXT NOT NULL REFERENCES cases(id), pack TEXT NOT NULL, code TEXT NOT NULL, tx TEXT, PRIMARY KEY(event,pack));
      CREATE INDEX IF NOT EXISTS case_pack_lookup ON case_packs(pack,event);
      CREATE INDEX IF NOT EXISTS case_owner ON cases(owner);
      CREATE INDEX IF NOT EXISTS case_reviewer ON cases(reviewer);`);
    return run(db);
  } finally {db.close();}
}

export function listCases(db:DatabaseSync, actor:CaseActor):CaseListItem[] {
  return db.prepare(`SELECT c.id,json_extract(c.source,'$.kind') AS kind,
    coalesce(json_extract(c.source,'$.resource'),json_extract(c.source,'$.ref'),c.id) AS label,
    json_extract(c.source,'$.ref') AS ref,c.owner,c.reviewer,s.stage,s.at AS updated FROM cases c JOIN case_steps s ON s.event=c.id
    AND s.revision=(SELECT max(revision) FROM case_steps WHERE event=c.id)
    WHERE c.owner=? OR c.reviewer=? ORDER BY (s.stage='closed'),s.at DESC,c.id`)
    .all(actor.org,actor.org) as CaseListItem[];
}
export function casePackLinks(db:DatabaseSync,id:string):CasePackLink[] {
  return db.prepare('SELECT pack AS id,code,tx AS matchingTx FROM case_packs WHERE event=? ORDER BY code').all(id) as CasePackLink[];
}
export function packCaseEvents(db:DatabaseSync,pack:string):PlatformEvent[] {
  return db.prepare('SELECT source FROM cases c JOIN case_packs p ON p.event=c.id WHERE p.pack=?').all(pack)
    .map(row=>JSON.parse(String(row.source)) as PlatformEvent);
}
export function readCase(db:DatabaseSync,id:string,actor:CaseActor):CaseRecord|null {
  const row=db.prepare('SELECT * FROM cases WHERE id=?').get(id);
  if(!row) return null;
  if(row.owner!==actor.org && row.reviewer!==actor.org) throw new CaseError(404,'CASE_NOT_VISIBLE');
  const rows=db.prepare('SELECT * FROM case_steps WHERE event=? ORDER BY revision').all(id);
  const last=rows.at(-1);
  if(!last) throw new Error('CASE_INCOMPLETE');
  const entries=rows.map(r=>({
    revision:Number(r.revision),action:r.action as CaseAction,actor:String(r.actor),org:r.org as string|null,
    at:String(r.at),note:String(r.note),evidence:JSON.parse(String(r.evidence)),outcome:r.outcome as CaseEntry['outcome'],
  }));
  return {event:JSON.parse(String(row.source)),owner:String(row.owner),reviewer:String(row.reviewer),
    stage:last.stage as CaseStage,revision:Number(last.revision),references:JSON.parse(String(row.refs)),entries};
}

export function advanceCase(db:DatabaseSync, id:string, actor:CaseActor, command:CaseCommand, orgs:string[], source:()=>NewCase|null):CaseRecord {
  db.exec('BEGIN IMMEDIATE');
  try {
    const record=readCase(db,id,actor);
    if(command.revision!==(record?.revision??0)) throw new CaseError(409,'CASE_CHANGED');
    const action=command.action as CaseAction;
    if(!permittedCaseActions(record,actor).includes(action)) throw new CaseError(403,'ACTION_NOT_ALLOWED');
    let stage:CaseStage;
    let note='';
    let evidence:EvidenceRef[]=[];
    let outcome:CaseEntry['outcome']=null;
    if(action==='take') {
      const owner=actor.org;
      const {reviewer}=command;
      if(command.owner!==undefined && command.owner!==owner) throw new CaseError(403,'ACTION_NOT_ALLOWED');
      if(typeof owner!=='string' || typeof reviewer!=='string' || owner===reviewer || !orgs.includes(owner) || !orgs.includes(reviewer))
        throw new CaseError(400,'DISTINCT_ORGS_REQUIRED');
      const result=source();
      if(!result || result.event.id!==id || (result.event.org && result.event.org!==actor.org)) throw new CaseError(404,'CASE_NOT_VISIBLE');
      db.prepare('INSERT INTO cases(id,owner,reviewer,source,refs) VALUES(?,?,?,?,?)').run(
        id,owner,reviewer,JSON.stringify(result.event),JSON.stringify(result.references));
      const link=db.prepare('INSERT INTO case_packs(event,pack,code,tx) VALUES(?,?,?,?)');
      for(const pack of result.packs) link.run(id,pack.id,pack.code,pack.matchingTx);
      stage='following';
    } else if(action==='claim') {
      stage='following';
    } else {
      note=typeof command.note==='string'?command.note.trim():'';
      if(!note || note.length>600) throw new CaseError(400,'NOTE_REQUIRED');
      const keys=command.evidence;
      if(!Array.isArray(keys) || !keys.length || keys.length>8 || new Set(keys).size!==keys.length)
        throw new CaseError(400,'EVIDENCE_REQUIRED');
      evidence=record!.references.filter(ref=>keys.includes(ref.key));
      if(evidence.length!==keys.length) throw new CaseError(400,'INVALID_EVIDENCE');
      if(action==='close') {
        if(typeof command.outcome!=='string' || !Object.hasOwn(caseResults,command.outcome))
          throw new CaseError(400,'RESULT_REQUIRED');
        outcome=command.outcome as CaseEntry['outcome'];
      }
      stage=action==='submit'?'review':action==='return'?'returned':'closed';
    }
    db.prepare(`INSERT INTO case_steps(event,revision,stage,action,actor,org,at,note,evidence,outcome) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(
      id,(record?.revision??0)+1,stage,action,actor.name,actor.org,new Date().toISOString(),note,JSON.stringify(evidence),outcome);
    const next=readCase(db,id,actor)!;
    db.exec('COMMIT');
    return next;
  } catch(error) {db.exec('ROLLBACK');throw error;}
}
