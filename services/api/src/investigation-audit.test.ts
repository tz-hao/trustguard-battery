import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalFailure,responseMetering,tariffRange } from './investigation-audit.js';
test('investigation state distinguishes failure, partial, lost lease and explicit cancellation',()=>{
  assert.equal(terminalFailure(0,'AI_NOT_CONFIGURED'),'unavailable');
  assert.equal(terminalFailure(0,'MODEL_TIMEOUT'),'failed');
  assert.equal(terminalFailure(2,'MODEL_TIMEOUT'),'partial');
  assert.equal(terminalFailure(2,'SESSION_REQUIRED'),'revoked');
  assert.equal(terminalFailure(2,'USER_CANCELLED'),'cancelled');
});
test('audit persists only bounded metering data and independently validates an actual charge',()=>{
  const usage={prompt_tokens:48,completion_tokens:11,total_tokens:59};
  assert.deepEqual(responseMetering({model:'deepseek-flash',usage:{...usage,arbitrary:'ignore'}}),{model:'deepseek-flash',usage,amount:null,currency:null});
  assert.equal(responseMetering({usage:{cost:1.2}}).amount,null);
  assert.equal(responseMetering({usage:{...usage,cost:'0.00120',currency:'CNY'}}).amount,'0.00120');
  assert.equal(responseMetering({choices:[]}).usage,null);
});
test('price range keeps sub-fen precision and requires both cache counters and a matching model',()=>{
  const usage={prompt_tokens:3,completion_tokens:1,total_tokens:4,prompt_cache_hit_tokens:1,prompt_cache_miss_tokens:2};
  const setting=JSON.stringify({model:'test',lower:[2,100,400],upper:[4,200,800]});
  const result=tariffRange('test',usage,setting);
  assert.equal(result?.lowerCny,'0.00000602');
  assert.equal(result?.upperCny,'0.00001204');
  assert.equal(tariffRange('different',usage,setting),null);
  assert.equal(tariffRange('test',{...usage,prompt_cache_hit_tokens:undefined},setting),null);
});
