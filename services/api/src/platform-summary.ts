import {writeFile,rename} from 'node:fs/promises';
import {readPlatformEventProjection} from './platform-events.js';
import {updatePlatformArchive} from './platform-archive.js';
import {readPackJourneys} from './pack-journeys.js';
import path from 'node:path';
import type {Database} from './database.js';
import type {Configuration} from './config.js';

// Keep the home snapshot small. Event visibility is applied per organization when reading the archive.
export function publishPlatformSummary(db:Database,config:Configuration) {
  const file=path.join(path.dirname(process.env.TRUSTGUARD_IDENTITIES_FILE!),'platform-summary-'+config.port+'.json');
  const localFixture=config.channel==='batterybusiness' && config.chaincode==='battery' &&
    config.identities.every(i=>/^(127\.0\.0\.1|localhost):\d+$/.test(i.gatewayEndpoint));
  let busy=false;
  async function refresh(){
    if(busy)return;
    busy=true;
    try {
      const {rows}=await db.pool.query(`SELECT
        (SELECT count(*)::int FROM asset_index) AS assets,
        (SELECT max(block_number)::text FROM ledger_events WHERE channel=$1) AS block`,[config.channel]);
      const tmp=file+'.'+process.pid+'.tmp';
      const [allPacks, projection]=await Promise.all([
        readPackJourneys(db.pool,config.channel).catch(()=>null),
        readPlatformEventProjection(db.pool,config.identities),
      ]);
      const journeys=allPacks?.filter(p=>p.recent) ?? null;
      const dir=path.dirname(file);
      await writeFile(tmp,JSON.stringify({updatedAt:new Date().toISOString(),channel:config.channel,chaincode:config.chaincode,localFixture,metrics:rows[0],journeys}),{mode:0o600});
      await rename(tmp,file);
      if(allPacks) updatePlatformArchive(path.join(dir,'platform-archive-'+config.port+'.sqlite'),allPacks,projection.events,projection.updatedAt);
    }catch{ /* The web page marks expired or missing snapshots unavailable. */ }
    finally{busy=false;}
  }
  void refresh();
  const timer=setInterval(()=>void refresh(),30000);
  timer.unref();
  return ()=>clearInterval(timer);
}
