import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { Database } from './database.js';
import type { FabricService } from './gateway.js';
import { withHolderReadAccess, type InspectionReference } from './report-subject.js';
import type { AuthenticatedActor, Organization, Role } from './types.js';

const item: InspectionReference = {
  id:'sim-report', assetId:'sim-pack', signerMSP:'LabOrgMSP', version:2,
  reportHash:'1'.repeat(64), sourceHash:'2'.repeat(64),
};
const reader = (role: Role = 'operator', mspId: Organization = 'PackOrgMSP') =>
  ({identity:{role,mspId},workspace:'business'} as AuthenticatedActor);

function fixture(holderMSP: Organization = 'PackOrgMSP') {
  const store = new DatabaseSync(':memory:');
  store.function('now', () => '2026-01-01T00:00:00Z');
  store.exec(`CREATE TABLE reports (id TEXT PRIMARY KEY, asset_id TEXT, version INTEGER,
    owner_msp TEXT, plaintext_hash TEXT, source_hash TEXT);
    CREATE TABLE report_grants(report_id TEXT, grantee_msp TEXT, expires_at TEXT NOT NULL,
      revoked_at TEXT, PRIMARY KEY(report_id, grantee_msp));`);
  const add = (id: string) => store.prepare('INSERT INTO reports VALUES(?,?,?,?,?,?)')
    .run(id,item.assetId,item.version,item.signerMSP,item.reportHash,item.sourceHash);
  add(item.id);
  const history: string[] = [];
  const fabric = {query:async (_who:unknown,kind:string,id:string) => {
    history.push(kind+' '+id);
    return {holderMSP};
  }} as unknown as FabricService;
  let lookups=0;
  const db = {pool:{query:async (sql:string,params:[string,string,string[]])=>{
    lookups++;
    // SQLite uses a JSON list in place of PostgreSQL's typed array parameter.
    const stmt=store.prepare(sql.replace('= ANY($3::text[])','IN (SELECT value FROM json_each($3))'));
    const rows=stmt.all({'$1':params[0], '$2':params[1], '$3':JSON.stringify(params[2])});
    return { rows:rows.map(r=>({...r,expires_at:r.expires_at ? new Date(String(r.expires_at)) : null})) };
  }}} as unknown as Database;
  return {store,add,history,count:()=>lookups,
    read:(actor=reader(),rows=[item])=>withHolderReadAccess(actor,item.assetId,rows,fabric,db)};
}

test('档案标记仅限符合下载岗位、当前持有方、业务会话和任务范围的交集', async t=>{
  const sim=fixture();
  t.after(()=>sim.store.close());
  for (const role of ['recycler','assembler','approver','admin','release','viewer'] as const) {
    assert.equal((await sim.read(reader(role)))[0].reportAccess,null);
  }
  for (const actor of [{...reader(),workspace:'management' as const}, {...reader(),taskAsset:'another'}]){
    assert.equal((await sim.read(actor))[0].reportAccess,null);
  }
  assert.equal(sim.history.length,0);
  assert.equal((await sim.read(reader('inspector','LabOrgMSP')))[0].reportAccess,null);
  assert.equal(sim.count(),0);
  for(const role of ['operator','custodian','manufacturer','inspector','auditor'] as const) {
    const actor=reader(role);
    if(role==='custodian') actor.taskAsset=item.assetId;
    assert.deepEqual((await sim.read(actor))[0].reportAccess,{readable:true, expiresAt:null});
  }
  assert.deepEqual(sim.history, Array(6).fill('asset sim-pack'));
});

test('仅使用报告元数据，按当前机构核对撤销和到期时间，多个版本共用一次查询',async t=>{
  const sim=fixture();
  t.after(()=>sim.store.close());
  const ids=['valid','expired','revoked','elsewhere'];
  const insert=sim.store.prepare('INSERT INTO report_grants VALUES(?,?,?,?)');
  const future='2026-01-01T01:00:00Z', current='2026-01-01T00:00:00Z';
  ids.forEach(id=>sim.add(id));
  insert.run('valid','PackOrgMSP',future,null);
  insert.run('expired','PackOrgMSP',current,null);
  insert.run('revoked','PackOrgMSP',future,current);
  insert.run('elsewhere','RecycleOrgMSP',future,current);
  const result=await sim.read(reader(), ids.map(id=>({...item,id})));
  assert.equal(sim.count(),1);
  assert.deepEqual(result.map(r=>r.reportAccess),[
    {readable:true,expiresAt:'2026-01-01T01:00:00.000Z'},null,null,{readable:true,expiresAt:null},
  ]);
  for(const row of result)assert.deepEqual(Object.keys(row).sort(),[...Object.keys(item),'reportAccess'].sort());
});

test('档案与存储的编号、资产、版本、签发机构、摘要不一致时无入口，元数据离线仍能看原记录',async t=>{
  const sim=fixture();
  t.after(()=>sim.store.close());
  const bad=[{id:'missing'},{assetId:'other'},{version:3},{signerMSP:'CellOrgMSP'},{sourceHash:'bad'},{reportHash:'bad'}];
  const result=await sim.read(reader(),bad.map(delta=>({...item,...delta})));
  assert.equal(result.length,bad.length);
  for(const row of result)assert.equal(row.reportAccess,null);
  sim.store.exec('ALTER TABLE reports RENAME TO not_available');
  assert.deepEqual(await sim.read(),[{...item,reportAccess:null}]);
});
