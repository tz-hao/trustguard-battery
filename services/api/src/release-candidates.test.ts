import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseAssessment, releaseBlockers } from './release-candidates.js';
import type { Asset } from './types.js';

const part = (id:string,type:Asset['type'],children:string[]=[]) => ({
  id, type, children, holderMSP:'PackOrgMSP', state:'ASSEMBLED', quality:'QC_PASSED',
  batchId:type==='CELL'?'lot-1':undefined, inspectionVersion:2,
} as Asset);

test('pending retests identify the exact asset or batch once, with the original release gate intact',()=>{
  const pack=part('p','PACK',['module']);
  const module=part('module','MODULE',['c1','c2']);
  const c1=part('c1','CELL'), c2=part('c2','CELL');
  const graph=new Map([pack,module,c1,c2].map(a=>[a.id,a]));
  const latest=new Map([['lot-1',{version:3,result:'QC_PASSED'}]]);
  const retests=new Set(['batch:lot-1:3','module:2','c1:1']);
  const result=releaseAssessment(pack,graph,latest,retests,new Set());
  assert.deepEqual(result.releaseBlockers,['存在待复检资产','批次待复检']);
  assert.deepEqual(result.releaseIssues,[
    {kind:'MODULE',subject:'module',reason:'存在待复检资产'},
    {kind:'BATCH',subject:'lot-1',reason:'批次待复检'},
  ]);
  module.inspectionVersion++;latest.get('lot-1')!.version++;
  assert.deepEqual(releaseBlockers(pack,graph,latest,retests,new Set()),[]);
  c1.quality='REVIEW_REQUIRED';
  assert.deepEqual(releaseAssessment(pack,graph,latest,retests,new Set()).releaseIssues,
    [{kind:'CELL',subject:'c1',reason:'存在未通过最新质检的资产'}]);
});
