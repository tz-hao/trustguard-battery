import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import { OverviewService } from './overview.js';
import type { Database } from './database.js';
import type { FabricService } from './gateway.js';
import type { InternalClient } from './internal-client.js';
import type { AuthenticatedActor } from './types.js';

test('the lab withholds a stale index match after a holder change or a non-simulation ledger read',async()=>{
  const actor={workspace:'management',identity:{mspId:'CellOrgMSP',role:'admin'}} as AuthenticatedActor;
  const asset={id:'fixture',code:'A'.repeat(24),holderMSP:'CellOrgMSP',simulation:true};
  const database={pool:{query:async(_sql:string,params:unknown[])=>{
    assert.deepEqual(params,['CellOrgMSP','fixture']);return {rows:[{id:'fixture'}]};
  }}} as unknown as Database;
  const fabric={query:async()=>asset} as unknown as FabricService;
  const service=new OverviewService(database,fabric,{} as InternalClient,[],'batterybusiness');
  const result=await service.labCodeSample(actor,'fixture');
  assert.deepEqual(Object.keys(result).sort(),['code','digest','holderMSP','id']);
  assert.match(result.digest,/^[0-9a-f]{64}$/);
  const unavailable=(err:unknown)=>err instanceof HttpException && err.getStatus()===404;
  asset.holderMSP='PackOrgMSP';
  await assert.rejects(service.labCodeSample(actor,'fixture'),unavailable);
  asset.holderMSP='CellOrgMSP';asset.simulation=false;
  await assert.rejects(service.labCodeSample(actor,'fixture'),unavailable);
});
