import { expect, test } from '@playwright/test';
import { startTransferWeb } from '../../../tests/fixtures/transfer_web.mjs';

// This server has an isolated identity directory and no link to the demonstration ledger.
// Invalid inputs must stop in the real Next route, before signing or forwarding the request.
test('独立服务在签名前拒绝越界健康快照和过期岗位请求', async ({request}) => {
  test.setTimeout(90_000);
  const queries=[];
  const site = await startTransferWeb({onQuery: kind=>queries.push(kind)});
  const post = (route, data) => request.post(site.url + '/api/bff/' + route, {data});
  try {
    expect((await post('session',{intent:'login',actorName:'lab-inspector'})).ok()).toBeTruthy();
    const sample = {assetId:'fixture-pack',sohBasisPoints:0,cycleCount:0,expectedActor:'lab-inspector'};
    for (const invalid of [{sohBasisPoints:null},{sohBasisPoints:'0'},{sohBasisPoints:10001},{sohBasisPoints:-1},
      {sohBasisPoints:0.8},{cycleCount:2147483648},{cycleCount:-1},{cycleCount:0.5},{cycleCount:null},{assetId:'  '}]) {
      const response = await post('imports/health',{...sample,...invalid});
      expect(response.status()).toBe(400);
      expect((await response.json()).code).toBe('INVALID_INPUT');
    }
    const report={assetId:'fixture-pack',result:'QC_PASSED',expectedActor:'lab-inspector'};
    expect((await post('inspections',{...report,requestId:'wrong'})).status()).toBe(400);
    expect((await post('inspections',{...report,expectedActor:'pack-operator'})).status()).toBe(403);
    expect((await post('inspections',{...report,result:'NOT_TESTED'})).status()).toBe(400);
    expect((await post('inspections',{...report,retest:'false'})).status()).toBe(400);
    expect(queries).toEqual([]);
    const detail = await request.get(site.url+'/api/bff/inspections?subject=fixture-pack');
    expect(await detail.json()).toMatchObject({state:{inspectionVersion:0},reports:[],retests:[],proposal:null});
    expect(queries.splice(0).sort()).toEqual(['asset','inspections','retest','retests']);
    const stale=await post('inspections',{...report,expectedVersion:0,retest:true});
    expect(stale.status()).toBe(409);
    expect((await stale.json()).code).toBe('RETEST_REQUIRED');
    expect(queries.sort()).toEqual(['asset','retest']);
    const changed = await post('imports/health',{...sample,expectedActor:'lab-auditor'});
    expect(changed.status()).toBe(403);
    expect((await changed.json()).code).toBe('SESSION_SCOPE_CHANGED');
    expect((await post('session',{logout:true})).ok()).toBeTruthy();
    expect((await post('session',{intent:'login',actorName:'pack-release'})).ok()).toBeTruthy();
    for (const route of ['release-request','commands/release-finalizations']) {
      const response = await post(route,{packId:'fixture-pack',expectedActor:'pack-operator'});
      expect(response.status()).toBe(403);
      expect((await response.json()).code).toBe('SESSION_SCOPE_CHANGED');
    }
  } finally {
    await site.close();
  }
});
