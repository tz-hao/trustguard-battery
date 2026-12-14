// Explicit, one-shot sample preparation. No dependency on the dashboard or demo login.
import assert from 'node:assert/strict';
import { readFile, realpath } from 'node:fs/promises';
import { createPrivateKey, sign } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ApiClient } from './api-client.mjs';
import { canonicalJson, loadConfiguration, sha256 } from '../dist/config.js';
import { Database } from '../dist/database.js';
import { FabricService } from '../dist/gateway.js';

const [mode='--check', channel, ...extra] = process.argv.slice(2);
const seed = mode === '--seed-empty';
const local = host => ['localhost', '127.0.0.1'].includes(host);
const stage = { name:'scope' };
let seq=0;

async function main() {
  assert((seed || mode==='--check') && !extra.length);
  assert(/^wr[0-9a-z]{6,20}$/.test(channel ?? '') && process.env.TRUSTGUARD_CHANNEL===channel);
  const dir=path.dirname(await realpath(process.env.TRUSTGUARD_IDENTITIES_FILE));
  const config=loadConfiguration();
  const database=new URL(config.databaseUrl);
  const storage=new URL(process.env.TRUSTGUARD_S3_ENDPOINT);
  assert(config.chaincode==='battery' && config.port!==13000);
  assert(local(database.hostname) && database.port && database.port!=='15432');
  assert(local(storage.hostname) && storage.port && storage.port!=='19000');
  assert(process.env.TRUSTGUARD_REPORT_BUCKET===channel+'-reports');
  const deployment=JSON.parse(await readFile(path.join(dir,'deployment-1.5.json'),'utf8'));
  assert(deployment.channel===channel && deployment.sequence===1 && deployment.network==='local');
  for(const actor of config.identities){
    const [host,port]=actor.gatewayEndpoint.split(':');
    assert(local(host) && Number(port)>=1024 && !['17051','19051','21051','23051'].includes(port));
    for(const file of [actor.privateKeyFile,actor.certificateFile,actor.gatewayTlsRootFile]){
      assert((await realpath(file)).startsWith(dir+path.sep));
    }
  }
  const actor=name=>config.identities.find(a=>a.name===name);
  const admins=['cell','pack','lab','recycle'].map(org=>actor(org+'-admin'));
  assert.equal(new Set(admins.map(a=>a.gatewayEndpoint)).size,4);
  const db=new Database(config.databaseUrl);
  const ledger=new FabricService(config);
  const client=new ApiClient(config.port);
  const prefix=suffix=>channel+'-'+suffix;
  async function post(who,route,data){
    stage.name=route;
    const response=await client.call(who,'POST',route,{requestId:prefix('sample-'+ ++seq),...data});
    if(response.status!==201) throw new Error('application response');
    return response.body;
  }
  async function command(who,action,data){
    const row=await post(who,'/commands/'+action,{data});
    assert(row.completed && row.stage==='ledger-verified' && row.txId && row.blockNumber!=null);
  }
  async function inspect(subject,result='QC_PASSED'){
    const id=prefix('report-'+seq);
    const content=Buffer.from(JSON.stringify({simulation:true,assetId:subject,result,version:1}));
    const binding={id,assetId:subject,version:1,plaintextHash:sha256(content)};
    const key=createPrivateKey(await readFile(actor('lab-inspector').privateKeyFile));
    const sourceSignature=sign('sha256',Buffer.from(canonicalJson(binding)),key).toString('base64');
    const saved=await post('lab-inspector','/reports',{...binding,sourceSignature,contentBase64:content.toString('base64')});
    assert(saved.stored && saved.hash===binding.plaintextHash && saved.sourceHash===sha256(canonicalJson(binding)));
    await command('lab-inspector',subject.startsWith('batch:')?'batch-inspections':'inspections',
      {id,assetId:subject,version:1,result,reportHash:saved.hash,sourceHash:saved.sourceHash});
  }
  async function measure(id,batchId,review){
    const header='asset_id,batch_id,chemistry,model,condition,capacity_mah,resistance_uohm,voltage_mv,temperature_c,simulation';
    const csv=Buffer.from(header+'\n'+id+','+batchId+',LFP,sim-3000,25C-1C,'+(review?'2520,2150':'3000,1500')+',3300,25,true\n');
    const issuedAt=new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
    const payload=JSON.stringify({sourceId:'lab-source',batchId,payloadHash:sha256(csv),issuedAt});
    const source=createPrivateKey(await readFile(path.join(dir,'services/source-signing.key')));
    const signature=sign(null,Buffer.from(payload),source).toString('base64');
    const saved=await post('lab-inspector','/imports/measurements',{sourceId:'lab-source',batchId,issuedAt,signature,contentBase64:csv.toString('base64')});
    assert.equal(saved.records,1);
  }
  async function register(type,id,serial,batchId=''){
    const cell=type==='CELL';
    const code=(cell?'SMA':'DMA')+type[0]+'B010000001E11'+serial;
    assert.equal(code.length,24);
    await command(cell?'cell-manufacturer':'pack-manufacturer','assets',{id,code,batchId,model:'sim-3000',
      manufacturedAt:'2024-01-01',manufactureSourceHash:sha256('simulated record '+id),
      designLifeMonths:96,specSourceHash:sha256('simulated model')});
  }
  async function makePack(scenario,serial){
    const base=prefix(scenario+'-'), cell=base+'cell', module=base+'module', pack=base+'pack', batch=base+'batch';
    await command('cell-manufacturer','batches',{id:batch,makerMSP:'CellOrgMSP',materialLotIds:[prefix('lot')],simulation:true});
    await register('CELL',cell,serial+1,batch);
    await register('MODULE',module,serial+2);
    await register('PACK',pack,serial+3);
    await command('cell-manufacturer','assembly-authorizations',{childId:cell,parentId:module,evidenceHash:sha256('supply '+cell)});
    for (const [parentId,child] of [[module,cell],[pack,module]]){
      await command('pack-assembler','assembly',{parentId,children:[child],revision:1,evidenceHash:sha256('assembly '+parentId)});
    }
    await measure(cell,batch,scenario==='outlier');
    await inspect(cell);
    await inspect(module);
    await inspect(pack,scenario==='retest'?'REVIEW_REQUIRED':'QC_PASSED');
    if(scenario==='retest'){
      await inspect('batch:'+batch);
      for(const subject of [module,'batch:'+batch]){
        await command('lab-auditor','retest-proposals',{subject,version:1,reasonHash:sha256('simulated recheck '+subject)});
      }
    }
    console.log('ledger verified',scenario);
  }
  try {
    stage.name='verify-environment';
    const peers=await Promise.all(admins.map(a=>ledger.height(a)));
    const policies=await Promise.all(admins.map(a=>ledger.query(a,'policy')));
    assert(policies.every(policy=>policy.simulationOnly===true));
    const {rows:[snapshot]}=await db.pool.query(`SELECT
      (SELECT count(*)::int FROM asset_index) AS assets,
      (SELECT count(*)::int FROM transaction_requests) AS requests,
      (SELECT count(*)::int FROM transaction_requests WHERE command->>'action'='Initialize' AND stage='ledger-verified') AS initialized,
      (SELECT count(*)::int FROM reports) AS reports,
      (SELECT count(*)::int FROM measurements) AS measurements,
      (SELECT count(*)::int FROM index_cursors WHERE channel=$1) AS indexed`,[channel]);
    console.log('isolated ledger',channel,peers.map(String),snapshot);
    if (!seed) return;
    stage.name='empty-chain-guard';
    assert(peers.every(height=>height===7n) && policies.every(policy=>policy.version===1));
    assert(snapshot.assets===0 && snapshot.requests===1 && snapshot.reports===0 && snapshot.measurements===0 &&
      snapshot.initialized===1 && snapshot.indexed===1);
    const health=await client.call('cell-viewer','GET','/health');
    assert(health.status===200 && health.body.mode==='fabric' && health.body.simulationData===true);
    const catalog=await client.call('pack-release','GET','/overview/assets');
    assert(catalog.status===200 && catalog.body.assets.length===0 && catalog.body.indexedBlock==='6');
    for(const [who,code,msp] of [['cell-admin','SMA','CellOrgMSP'],['pack-admin','DMA','PackOrgMSP']]){
      await command(who,'makers',{code,name:'模拟制造企业 '+code,msp,simulation:true,sourceHash:sha256('demo '+code)});
    }
    await command('cell-manufacturer','material-lots',{id:prefix('lot'),ownerMSP:'CellOrgMSP',sourceHash:sha256('demo lot'),simulation:true});
    await makePack('normal',1700100);
    await makePack('outlier',1700200);
    await makePack('retest',1700300);
    stage.name='index-readback';
    for(let retry=0; retry<20; retry++){
      const view=await client.call('pack-release','GET','/overview/releases');
      if(view.status===200 && view.body.packs?.length===3){
        const ready=view.body.packs.filter(p=>p.releaseBlockers.length===0);
        const blocked=view.body.packs.find(p=>p.id===prefix('retest-pack'));
        if(ready.length===2 && blocked?.releaseBlockers.includes('批次待复检') &&
            blocked.releaseBlockers.includes('存在待复检资产')){
          console.log('ready',ready.map(p=>p.code),'retest',blocked.code);
          return;
        }
      }
      await delay(500);
    }
    throw new Error('index readback');
  } finally {
    client.close();
    await ledger.close();
    await db.close();
  }
}
main().catch(()=>{
  console.error('Sample preparation stopped at',stage.name,'step',seq,'Inspect the isolated state before any further writes.');
  process.exitCode=1;
});
