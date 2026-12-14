import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BusinessIdentity } from './types.js';
import {findGrant,workspaceAllows,type WorkspaceGrant} from './workspace-access.js';

test('short grant locks do not fail unrelated reads or restore a revoked session',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'tg-grant-'));
  const file=path.join(dir,'demo-sessions.sqlite');
  const db=new DatabaseSync(file);
  const previous=process.env.TRUSTGUARD_IDENTITIES_FILE;
  const identity={name:'demo',mspId:'CellOrgMSP'} as BusinessIdentity;
  const digest='a'.repeat(64);
  let commit:ReturnType<typeof setTimeout> | undefined;
  try {
    process.env.TRUSTGUARD_IDENTITIES_FILE=path.join(dir,'identities.json');
    db.exec('CREATE TABLE sessions(digest,actor,organization,expires); CREATE TABLE session_scopes(digest,workspace,task_asset)');
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(digest,identity.name,identity.mspId,Date.now()+60_000);
    db.prepare('INSERT INTO session_scopes VALUES(?,?,NULL)').run(digest,'business');
    for(const revoke of [false,true]){
      db.exec('BEGIN EXCLUSIVE');
      if(revoke) db.prepare('DELETE FROM sessions WHERE digest=?').run(digest);
      // The writer runs on this event loop too. A synchronous busy wait cannot pass.
      commit=setTimeout(()=>db.exec('COMMIT'),15);
      const grant=await findGrant(identity,digest);
      if(revoke) assert.equal(grant,undefined);
      else assert.equal(grant?.workspace,'business');
    }
  } finally {
    clearTimeout(commit);
    if(previous===undefined) delete process.env.TRUSTGUARD_IDENTITIES_FILE;
    else process.env.TRUSTGUARD_IDENTITIES_FILE=previous;
    db.close();
  }
});

const business:WorkspaceGrant={workspace:'business',task_asset:null};
const management:WorkspaceGrant={workspace:'management',task_asset:null};
test('review and governance authority are distinct for the same audit certificate',()=>{
  assert.equal(workspaceAllows('auditor','POST','/commands/policy-approvals',business),false);
  assert.equal(workspaceAllows('auditor','POST','/commands/policy-approvals'),false);
  assert.equal(workspaceAllows('auditor','POST','/commands/policy-approvals',management),true);
  assert.equal(workspaceAllows('auditor','POST','/commands/retest-proposals',management),false);
  assert.equal(workspaceAllows('auditor','POST','/commands/retest-proposals',business),true);
  assert.equal(workspaceAllows('inspector','POST','/commands/retest-proposals',business),false);
});
test('a PACK task permits the operator to propose and apply a scoped date change, with separate audit signing',()=>{
  const task:WorkspaceGrant={workspace:'business',task_asset:'pack-under-review'};
  assert.equal(workspaceAllows('operator','POST','/commands/lifecycle-corrections',task),true);
  assert.equal(workspaceAllows('operator','POST','/commands/lifecycle-correction-applications',task),true);
  assert.equal(workspaceAllows('operator','POST','/commands/lifecycle-correction-approvals',task),false);
  assert.equal(workspaceAllows('custodian','POST','/commands/lifecycle-corrections',task),false);
  assert.equal(workspaceAllows('auditor','POST','/commands/lifecycle-correction-approvals',management),true);
});
test('laboratory samples require an active management admin read grant',()=>{
  const route='/overview/lab-code-sample';
  assert.equal(workspaceAllows('admin','GET',route,management),true);
  for(const grant of [undefined,business]) assert.equal(workspaceAllows('admin','GET',route,grant),false);
  for(const role of ['auditor','viewer','manufacturer']) assert.equal(workspaceAllows(role,'GET',route,management),false);
  assert.equal(workspaceAllows('admin','POST',route,management),false);
});
test('administrative sessions preserve independent product approval and observer permissions',()=>{
  assert.equal(workspaceAllows('admin','POST','/commands/release-approvals',management),false);
  assert.equal(workspaceAllows('admin','POST','/commands/release-finalizations',management),false);
  assert.equal(workspaceAllows('viewer','GET','/overview/audit',management),false);
  assert.equal(workspaceAllows('viewer','POST','/commands/policy-candidates',management),false);
});

test('isolated code check ticket authorizes only the two read operations',()=>{
  const ticket:WorkspaceGrant={workspace:'management',task_asset:'@lab:A7:read'};
  assert.equal(workspaceAllows('admin','GET','/overview/lab-code-sample',ticket),true);
  assert.equal(workspaceAllows('admin','GET','/codes/'+'a'.repeat(24),ticket),true);
  assert.equal(workspaceAllows('admin','GET','/overview/audit',ticket),false);
  assert.equal(workspaceAllows('admin','POST','/commands/policy-candidates',ticket),false);
  assert.equal(workspaceAllows('auditor','GET','/overview/lab-code-sample',ticket),false);
});

test('isolated decision tickets have one role, one case, and no business command grant',()=>{
  const cases={a1:'manufacturer',a2:'release',a3:'inspector',a4:'custodian',a5:'custodian',a6:'admin',a8:'manufacturer'};
  for(const [id,role] of Object.entries(cases)){
    const grant:WorkspaceGrant={workspace:'management',task_asset:'@lab:fixture:'+id};
    for(const other of Object.keys(cases)){
      const route='/lab/decision/'+other;
      assert.equal(workspaceAllows(role,'POST',route,grant),other===id && id!=='a3');
      for(const ordinary of [management,business,undefined])assert.equal(workspaceAllows(role,'POST',route,ordinary),false);
    }
    assert.equal(workspaceAllows(role,'GET','/lab/fixtures/a3',grant),id==='a3');
    assert.equal(workspaceAllows(role,'POST','/reports',grant),id==='a3');
    for(const route of ['/commands/transfer-acceptances','/commands/scrap-confirmations','/release/requests','/commands/policy-candidates','/lab/endorse-probe'])
      assert.equal(workspaceAllows(role,'POST',route,grant),false);
  }
});
