import {expect,test} from '@playwright/test';
import {advanceCase,casePackLinks,listCases,packCaseEvents,readCase,withCases,type CaseCommand} from '../src/lib/server/event-case-store';
import type {CaseActor} from '../src/lib/event-cases';
import type {PlatformEvent} from '../src/lib/platform-events';

test('异常按机构办理，退回和结案保留各自的原始依据',async({},info)=>{
  const file=info.outputPath('case-regression.sqlite');
  const owner:CaseActor={name:'pack-admin',org:'PackOrgMSP'};
  const reviewer:CaseActor={name:'lab-admin',org:'LabOrgMSP'};
  const other:CaseActor={name:'cell-admin',org:'CellOrgMSP'};
  const event:PlatformEvent={id:'a'.repeat(64),kind:'risk',org:owner.org,resource:'sample-pack',ref:'sample-credential',
    action:'RiskAttestation',state:'high',reason:'MISSING_MEASUREMENTS',tx:null,block:null,steps:[],
    createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z'};
  const digest={key:'digest',label:'签发时的证据摘要',reference:'b'.repeat(64)};
  const pack={id:'sample-pack',code:'A'.repeat(24),matchingTx:null};
  const source=()=>({event,references:[digest],packs:[pack]});
  const apply=(actor:CaseActor,command:CaseCommand)=>withCases(file,db=>
    advanceCase(db,event.id,actor,command,['PackOrgMSP','LabOrgMSP','CellOrgMSP'],source));
  expect(()=>apply(owner,{action:'take',revision:0,reviewer:owner.org})).toThrow('DISTINCT_ORGS_REQUIRED');
  expect(()=>apply(other,{action:'take',revision:0,reviewer:reviewer.org})).toThrow('CASE_NOT_VISIBLE');
  expect(()=>apply(owner,{action:'take',revision:0,owner:other.org,reviewer:reviewer.org})).toThrow('ACTION_NOT_ALLOWED');
  apply(owner,{action:'take',revision:0,reviewer:reviewer.org});
  withCases(file,db=>{
    expect(listCases(db,other)).toEqual([]);
    expect(()=>readCase(db,event.id,other)).toThrow('CASE_NOT_VISIBLE');
    expect(casePackLinks(db,event.id)).toEqual([pack]);
    expect(packCaseEvents(db,pack.id)).toEqual([event]);
  });
  expect(()=>apply(owner,{action:'take',revision:0})).toThrow('CASE_CHANGED');
  const findings={note:'已核对签发记录',evidence:['digest']};
  expect(()=>apply(owner,{action:'submit',revision:1,...findings,evidence:['unrelated']})).toThrow('INVALID_EVIDENCE');
  apply(owner,{action:'submit',revision:1,...findings});
  expect(()=>apply(owner,{action:'close',revision:2,...findings,outcome:'confirmed'})).toThrow('ACTION_NOT_ALLOWED');
  apply(reviewer,{action:'return',revision:2,...findings});
  apply(owner,{action:'submit',revision:3,...findings});
  const final=apply(reviewer,{action:'close',revision:4,...findings,outcome:'cleared'});
  expect(final.entries.map(entry=>entry.action)).toEqual(['take','submit','return','submit','close']);
  expect(final.entries.at(-1)).toMatchObject({org:reviewer.org,outcome:'cleared',evidence:[digest]});
  expect(()=>apply(reviewer,{action:'return',revision:5,...findings})).toThrow('ACTION_NOT_ALLOWED');
  expect(withCases(file,db=>readCase(db,event.id,reviewer))).toEqual(final);
});
