import assert from 'node:assert/strict';
import { request } from '@playwright/test';
import { ApiClient } from './api-client.mjs';

const args=process.argv.slice(2);
async function checkConfiguration(){
  const api=new ApiClient();
  try {
    const {status,body}=await api.call('lab-inspector','GET','/ai/status');
    assert.equal(status,200);
    console.log(JSON.stringify({enabled:body.enabled,configured:body.configured,model:body.model,connectivityVerified:false}));
  } finally {api.close();}
}

async function compareLive(){
  const ids=args.flatMap((arg,i)=>arg==='--batch'?[args[i+1]]:[]);
  assert.ok(ids.length===2 && new Set(ids).size===2 && ids.every(id=>/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(id)), 'Provide two distinct --batch values');
  const url=new URL(process.env.TRUSTGUARD_WEB_URL??'http://127.0.0.1:3100');
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
  const ctx=await request.newContext({baseURL:url.origin});
  try{
    assert.ok((await ctx.post('/api/bff/session',{data:{actorName:'lab-inspector'}})).ok());
    const compare=[];
    for(const batchId of ids){
      const start=performance.now();
      const opened=await ctx.post('/api/bff/investigations',{data:{action:'open',batchId,consent:true}});
      assert.ok(opened.ok(),'Scoped batch unavailable');
      const {id,baseline}=await opened.json();
      const baselineMs=Math.round(performance.now()-start);
      let expectedSteps=0;
      let completed=false;
      for(let round=0;round<6;round++){
        const response=await ctx.post('/api/bff/investigations',{data:{action:'advance',id,expectedSteps}});
        const result=await response.json();
        assert.ok(response.ok(),result.code??'STEP_FAILED');
        assert.ok(['complete','ready'].includes(result.state),result.failure??result.state);
        expectedSteps=result.steps.length;
        if(result.state==='complete'){
          assert.deepEqual([...result.report.references].sort(),result.steps.map(s=>s.id).sort(),'Evidence references do not cover the observed tool calls');
          const expected=[...new Set(baseline.current.map(p=>p.packId))].sort();
          const former=[...new Set(baseline.historical.filter(p=>p.historicalOnly).map(p=>p.packId))].sort();
          const facts=tool=>result.steps.find(s=>s.tool===tool)?.facts??[];
          assert.deepEqual(facts('inspect_quality').filter(f=>f.review).map(f=>f.assetId).sort(),[...baseline.needsReview].sort());
          assert.deepEqual([...new Set(facts('trace_current').map(f=>f.packId))].sort(),expected);
          assert.deepEqual([...new Set(facts('trace_history').filter(f=>f.historicalOnly).map(f=>f.packId))].sort(),former);
          const custody=facts('check_custody');
          assert.deepEqual(custody.map(f=>f.packId).sort(),[...new Set([...expected,...former])].sort());
          assert.ok(custody.every(f=>f.holder && f.state && f.txId),'Missing custody evidence');
          assert.deepEqual([...result.report.currentPacks].sort(),expected);
          assert.deepEqual([...result.report.historicalOnly].sort(),former);
          const usage=[...result.steps,result.report].map(s=>s.usage);
          assert.ok(usage.every(u=>Number.isSafeInteger(u?.total_tokens) && u.total_tokens>0),'Missing provider usage');
          compare.push({batchId,task:id,baselineMs,elapsedMs:Math.round(performance.now()-start),calls:expectedSteps+1,
            tools:result.steps.map(s=>s.tool),usage,totalTokens:usage.reduce((total,u)=>total+u.total_tokens,0),model:result.report.model});
          completed=true;break;
        }
      }
      assert.ok(completed,'No completed report');
    }
    console.log(JSON.stringify(compare,null,2));
    assert.notDeepEqual([...compare[0].tools].sort(),[...compare[1].tools].sort(),'Scenarios did not demonstrate different tool selections');
  }finally{
    await ctx.post('/api/bff/session',{data:{logout:true}}).catch(()=>{});
    await ctx.dispose();
  }
}
try{
  if(args.includes('--live'))await compareLive();
  else await checkConfiguration();
}catch(error){
  console.error(error instanceof Error ? error.message.slice(0,160) : 'AI verification failed');
  process.exitCode=1;
}
