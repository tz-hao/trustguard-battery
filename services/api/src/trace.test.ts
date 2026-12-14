import test from 'node:test';
import assert from 'node:assert/strict';
import { affectedPacks, type AssemblyEdge } from './trace.js';
import type { Asset } from './types.js';

test('batch trace includes overlapping history and excludes temporally impossible ancestors',()=>{
  const cell={id:'c',type:'CELL'} as Asset,module={id:'m',type:'MODULE'} as Asset,old={id:'old',type:'PACK'} as Asset,future={id:'future',type:'PACK'} as Asset;
  const edge=(id:string,parentId:string,childId:string,activeFrom:string,activeTo:string|null):AssemblyEdge=>({id,parentId,childId,activeFrom,activeTo,revision:1,txId:'tx'});
  const edges=[edge('cm','m','c','2026-01-01T00:00:00Z','2026-02-01T00:00:00Z'),
    edge('mp','old','m','2026-01-05T00:00:00Z','2026-02-01T00:00:00Z'),
    edge('new','future','m','2026-03-01T00:00:00Z',null)];
  assert.deepEqual(affectedPacks([cell],[cell,module,old,future],edges,true).packIds,['old']);
  assert.deepEqual(affectedPacks([cell],[cell,module,old,future],edges,false).packIds,[]);
  assert.deepEqual(affectedPacks([cell],[future,old,module,cell],[...edges].reverse(),true),affectedPacks([cell],[cell,module,old,future],edges,true));
});

test('boundary at a shared timestamp uses block order and marks an unresolved in-block boundary',()=>{
  const cell={id:'c',type:'CELL'} as Asset, module={id:'m',type:'MODULE'} as Asset, pack={id:'p',type:'PACK'} as Asset;
  const at='2026-02-01T12:00:00Z';
  const cellEdge:AssemblyEdge={id:'cm',parentId:'m',childId:'c',activeFrom:at,activeTo:at,revision:1,txId:'cm',fromBlock:'10',toBlock:'20'};
  const packEdge:AssemblyEdge={id:'mp',parentId:'p',childId:'m',activeFrom:at,activeTo:null,revision:1,txId:'mp',fromBlock:'19'};
  const trace=(fromBlock:string)=>affectedPacks([cell],[cell,module,pack],[cellEdge,{...packEdge,fromBlock}],true);
  assert.deepEqual(trace('19').packIds,['p']);
  assert.deepEqual(trace('21').packIds,[]);
  assert.deepEqual(trace('20').packIds,[]);
  assert.equal(trace('20').uncertainPaths.length,1);
});
