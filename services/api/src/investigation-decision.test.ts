import test from 'node:test';
import assert from 'node:assert/strict';
import { modelDecision, decisionFailure, incompleteInvestigation } from './investigation-decision.js';

test('a proposed finish must cover the observed investigation scope',()=>{
  const quality={reference:'E1',query:'inspect_quality',records:2,needsReview:0} as const;
  const flagged={...quality,needsReview:1};
  const current={reference:'E2',query:'trace_current',records:0} as const;
  const history={reference:'E3',query:'trace_history',records:0} as const;
  const custody={reference:'E4',query:'check_custody',records:1} as const;
  assert.equal(incompleteInvestigation([flagged,current],2,'current_installation'),null);
  assert.equal(incompleteInvestigation([flagged],2,'current_installation'),'INCOMPLETE_IMPACT_EVIDENCE');
  assert.equal(incompleteInvestigation([flagged,current],2,'full_impact'),'INCOMPLETE_IMPACT_EVIDENCE');
  assert.equal(incompleteInvestigation([],2),'INCOMPLETE_QUALITY_EVIDENCE');
  assert.equal(incompleteInvestigation([quality],3),'INCOMPLETE_QUALITY_EVIDENCE');
  assert.equal(incompleteInvestigation([quality],2),null);
  assert.equal(incompleteInvestigation([flagged,current],2),'INCOMPLETE_IMPACT_EVIDENCE');
  assert.equal(incompleteInvestigation([flagged,current,history],2),null);
  assert.equal(incompleteInvestigation([flagged,current,{...history,records:1}],2),'INCOMPLETE_CUSTODY_EVIDENCE');
  assert.equal(incompleteInvestigation([flagged,current,{...history,records:1},{...custody,records:0}],2),'INCOMPLETE_CUSTODY_EVIDENCE');
  assert.equal(incompleteInvestigation([flagged,{...history,records:1},custody,current],2),null);
});

function response(name:string,args:unknown){
  return {model:'offline-test',choices:[{finish_reason:'tool_calls',message:{
    tool_calls:[{type:'function',function:{name,arguments:JSON.stringify(args)}}]
  }}]};
}

test('only offered read tools are accepted and their scope cannot be changed by model arguments',()=>{
  assert.equal(modelDecision(response('trace_current',{}),['trace_current'],[],[]).name,'trace_current');
  assert.throws(()=>modelDecision(response('modify_asset',{}),['trace_current'],[],[]));
  assert.throws(()=>modelDecision(response('trace_current',{batchId:'outside-scope'}),['trace_current'],[],[]));
  assert.throws(()=>modelDecision(response('inspect_quality',{}),['trace_history'],['E1'],[]));
});
test('report only accepts offered completion, authorized references and known review suggestions',()=>{
  const args={references:['E1'],suggestion:'补充检测证据'};
  const allowed=['补充检测证据'] as const;
  assert.deepEqual(modelDecision(response('finish',args),['finish'],['E1'],allowed).conclusion,args);
  assert.throws(()=>modelDecision(response('finish',args),['inspect_quality'],[],allowed));
  assert.throws(()=>modelDecision(response('finish',args),['finish'],['E2'],allowed));
  assert.throws(()=>modelDecision(response('finish',args),['finish'],['E1','E2'],allowed));
  assert.throws(()=>modelDecision(response('finish',{...args,references:['E1','E1']}),['finish'],['E1'],allowed));
  assert.throws(()=>modelDecision(response('finish',{...args,suggestion:'人工评估召回范围'}),['finish'],['E1'],allowed));
  assert.throws(()=>modelDecision(response('finish',{...args,suggestion:'执行操作'}),['finish'],['E1'],allowed));
});
test('an incomplete or multiple-call response does not produce a successful step',()=>{
  const result=response('trace_current',{});
  result.choices[0].finish_reason='length';
  assert.throws(()=>modelDecision(result,['trace_current'],[],[]));
  result.choices[0].finish_reason='tool_calls';
  result.choices[0].message.tool_calls.push(result.choices[0].message.tool_calls[0]);
  assert.throws(()=>modelDecision(result,['trace_current'],[],[]));
});
test('records a safe cause when a real response fails the finish contract',()=>{
  const valid={references:['E1','E2'],suggestion:'当前证据未提示批次影响'};
  const offered=['当前证据未提示批次影响'] as const;
  function failure(raw:unknown){
    try{modelDecision(raw,['finish'],['E1','E2'],offered);return null;}
    catch(error){return decisionFailure(error);}
  }
  assert.equal(failure(response('finish',{...valid,references:['E1']})),'INCOMPLETE_REFERENCES');
  assert.equal(failure(response('finish',{...valid,suggestion:'incorrect text'})),'UNSUPPORTED_SUGGESTION');
  const multi=response('finish',valid);
  multi.choices[0].message.tool_calls.push(multi.choices[0].message.tool_calls[0]);
  assert.equal(failure(multi),'MODEL_TOOL_COUNT');
});
