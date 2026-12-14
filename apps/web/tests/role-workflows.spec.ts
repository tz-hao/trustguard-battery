import {expect, test, type Page, type Route} from '@playwright/test';
import {createHash} from 'node:crypto';
import {isBatteryLookupCode} from '../src/lib/dossier';

// Sessions go through Next. All business requests in these workflows terminate in the browser.
const parties = ['CellOrgMSP','LabOrgMSP','PackOrgMSP','RecycleOrgMSP'];
const admins = ['cell','lab','pack','recycle'];
const policy = {version:2, requiredOrgs:parties.slice(0,3), highRiskOrgs:parties, releaseSeconds:600, maxRiskSeconds:600};
const pack = {
  id:'work-pack', code:'DMAPB010000001E110000202', type:'PACK', simulation:true,
  makerCode:'DMA', makerMSP:'PackOrgMSP', holderMSP:'PackOrgMSP', model:'sim-3000', chemistry:'LFP',
  state:'ASSEMBLED', statusLabel:'已装配', releaseBlockers:[], quality:'QC_PASSED', inspectionVersion:1,
  manufacturedAt:'2024-01-01', designLifeMonths:96, version:3, children:[], updatedAt:'2025-01-01T00:00:00Z',
  txId:'test-registration', evidence:{txId:'test-registration',source:'FABRIC_COMMITTED_STATE',simulation:true},
  installedAt:null as string|null, firstUseAt:null as string|null, retiredAt:null as string|null,
  recyclingReceivedAt:null as string|null, scrappedAt:null as string|null, scrapped:false,
};
type Command = {requestId:string;expectedActor:string;id?:string;packId?:string;data?:Record<string,string>};
const receipt = (route:Route, body:Command, txId:string) =>
  route.fulfill({json:{completed:true, requestId:body.requestId, stage:'ledger-verified',txId}});

async function openAs(page:Page, name:string, path:string) {
  // Discard the previous page before replacing its session to avoid background reads under the new role.
  await page.goto('about:blank');
  await page.request.post('/api/bff/session',{data:{logout:true}});
  const result=await page.request.post('/api/bff/session',{data:{actorName:name,intent:'login'}});
  expect(result.ok()).toBe(true);
  expect((await result.json()).actor.name).toBe(name);
  await page.goto(path);
  await expect(page.locator('main')).toHaveAttribute('data-route',path.split('?')[0]);
}
test.beforeEach(async ({page,baseURL})=>{
  expect(['127.0.0.1','localhost']).toContain(new URL(baseURL!).hostname);
  await page.route('**/api/bff/**',route=>{
    if(new URL(route.request().url()).pathname==='/api/bff/session' && route.request().method()==='GET')return route.continue();
    return route.fulfill({status:404,json:{code:'ISOLATED_ROUTE_UNAVAILABLE'}});
  });
});
test.afterEach(async ({page})=>{
  await page.request.post('/api/bff/session',{data:{logout:true}});
});

test('过期交接从待签收移到待取消，原包不能直接重开', async ({page})=>{
  const now = Date.parse('2026-12-01T10:00:00Z');
  await page.clock.install({time:new Date(now)});
  await page.clock.pauseAt(new Date(now+1000));
  const sent={id:'old-transfer',packId:pack.id,fromMSP:'PackOrgMSP',toMSP:'RecycleOrgMSP',state:'SENT',
    receiptHash:'a'.repeat(64),assetVersion:pack.version,expiresAt:new Date(now+3000).toISOString(),
    createdTx:'first',sentTx:'next',txId:'next',blockNumber:'12',pack:{...pack,state:'RETIRED'}};
  const finished = {...sent,id:'closed',state:'COMMITTED',committedTx:'done'};
  await page.route('**/api/bff/transfers',r=>r.fulfill({json:{packs:[],transfers:[sent,finished]}}));
  await openAs(page,'recycle-custodian','/transfers');
  const filters=page.getByRole('group',{name:'筛选交接单'});
  const row=page.locator('[data-row-key="old-transfer"]');
  await expect(row.getByRole('button',{name:'签收凭证'})).toBeVisible();
  await page.clock.fastForward(4000);
  await expect(row.getByRole('button',{name:'签收凭证'})).toHaveCount(0);
  await expect(filters.getByRole('button',{name:/待签收/})).toContainText('0');
  await expect(filters.getByRole('button',{name:/已过期/})).toContainText('1');
  await filters.getByRole('button',{name:/已过期/}).click();
  await expect(row).toContainText('已过期');
  await expect(row.getByRole('button',{name:'取消交接',exact:true})).toBeEnabled();
  await expect(page.locator('[data-row-key="closed"]')).toHaveCount(0);
  await expect(row).not.toContainText('待签收');
  await page.reload();
  await expect(row).toContainText('已过期');
});

test('复检待办区分检测签发与独立提议，已合格的模组、批次也提示待复检',async({page})=>{
  const item={...pack,id:'ret-module',type:'MODULE',retestPending:true};
  const flagged={...pack,id:'ret-pack',quality:'REVIEW_REQUIRED',retestPending:false};
  const batch={id:'ret-batch',quality:'QC_PASSED',inspectionVersion:1,retestPending:true};
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[item,flagged,{...flagged,id:'finished',state:'PROCESSED'}]}}));
  await page.route('**/api/bff/batches',r=>r.fulfill({json:{batches:[batch]}}));
  await page.route('**/api/bff/inspections',r=>r.fulfill({json:{measurements:[],inspections:[],reports:[]}}));
  await page.route('**/api/bff/inspections?subject=*',r=>{
    const id=new URL(r.request().url()).searchParams.get('subject');
    const subject=id===item.id?item:id===flagged.id?flagged:batch;
    return r.fulfill({json:{state:subject,reports:[],proposal:subject.retestPending?{version:1,proposedTx:'demo-proof'}:null}});
  });
  await openAs(page,'lab-inspector','/inspections');
  const group=page.getByRole('region',{name:'复检待办'});
  await expect(group.getByRole('button',{name:/ret-module/})).toBeVisible();
  await expect(group).not.toContainText('finished');
  await expect(group.getByRole('button',{name:/ret-pack/})).toHaveCount(0);
  await group.getByRole('button',{name:/ret-batch/}).click();
  const panel=page.locator('.quality-review');
  await expect(panel.getByLabel('质检对象')).toHaveValue('batch:ret-batch');
  await expect(panel).toContainText('上次合格');
  await expect(panel.getByRole('button',{name:'独立签发复检'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'提出复检'})).toHaveCount(0);
  await openAs(page,'lab-auditor','/inspections');
  await expect(group.getByRole('button',{name:/ret-module/})).toHaveCount(0);
  await group.getByRole('button',{name:/ret-pack/}).click();
  await expect(panel.getByRole('button',{name:'提出复检'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'独立签发复检'})).toHaveCount(0);
});

test('审批优先显示当前待办，旧申请不引导重复放行，阻塞原因指向具体对象',async({page})=>{
  const make=(id:string,pid:string,state:string,expiresAt:string)=>({id,packId:pid,state,expiresAt,
    policyVersion:policy.version,requiredOrgs:parties.slice(0,3),approvals:[],snapshotHash:'snapshot',
    risk:{id:'risk',level:'LOW',modelVersion:'1',issuedAt:pack.updatedAt,expiresAt}});
  const past='2020-06-05T00:00:00Z',future=new Date(Date.now()+70000).toISOString();
  const old=make('old','previous','PENDING',past);
  await page.route('**/api/bff/releases',r=>r.fulfill({json:{currentPolicy:policy,releases:[make('done','previous','COMPLETED',past),old,make('live','active','PENDING',future)],
    packs:[{...pack,id:'previous',state:'RELEASED',releaseBlockers:['PACK 未处于已装配状态']},{...pack,releaseBlockers:['批次待复检'],releaseIssues:[{kind:'BATCH',subject:'lot-567',reason:'批次待复检'}]}]}}));
  await openAs(page,'pack-release','/approvals');
  await expect(page.locator('.approval-record').first()).toHaveAttribute('data-row-key','live');
  await page.getByRole('button',{name:'已过期',exact:true}).click();
  const record=page.locator('.approval-record[data-row-key="old"]');
  await expect(record).toContainText('已有放行记录');
  await expect(record).not.toContainText('请重新发起');
  await expect(page.getByText('lot-567',{exact:false}).first()).toBeVisible();
  await expect(page.locator('#release-pack')).toHaveCount(0);
});

test('已签收的过期单只允许取消，核验回执后可自愿新建且不复用旧凭证', async ({page})=>{
  const sample={...pack,state:'RETIRED'};
  const old={id:'past-accepted',packId:pack.id,fromMSP:'PackOrgMSP',toMSP:'RecycleOrgMSP',
    receiptHash:'a'.repeat(64),assetVersion:pack.version,expiresAt:'2020-08-11T00:00:00Z',
    createdTx:'first',sentTx:'second',acceptedTx:'third',blockNumber:'12',pack:sample};
  const posts:string[]=[];
  await page.route('**/api/bff/transfers',r=>r.fulfill({json:{
    packs:[sample],transfers:[{...old,state:posts.length?'CANCELLED':'ACCEPTED',cancelledTx:posts[0]}],
  }}));
  await page.route('**/api/bff/commands/*',r=>{
    const body:Command=r.request().postDataJSON();
    if(!r.request().url().endsWith('/transfer-cancellations') || body.data?.id!==old.id || posts.length) return r.abort();
    posts.push('test-cancel');
    return receipt(r,body,posts[0]);
  });
  await openAs(page,'pack-custodian','/transfers');
  const row=page.locator('.handoff-record');
  await expect(row).toContainText('已过期');
  await expect(page.locator('#transfer-pack-select')).toHaveCount(0);
  await expect(row.getByRole('button',{name:'提交持有权变更'})).toHaveCount(0);
  const start=page.getByRole('button',{name:'为原电池包新建交接单'});
  await expect(start).toHaveCount(0);
  await row.getByRole('button',{name:'取消交接'}).click();
  await expect(row).toContainText('已取消');
  await start.click();
  await expect(page.locator('#transfer-pack-select')).toHaveValue(sample.id);
  await expect(page.locator('#transfer-dest-select')).toHaveValue('RecycleOrgMSP');
  await expect(page.getByLabel('发出凭证 SHA-256',{exact:true})).toHaveValue('');
  await expect(page.getByRole('button',{name:'创建交接单',exact:true})).toBeDisabled();
  expect(posts).toEqual(['test-cancel']);
});

for (const high of [false,true]) {
  test((high?'高风险四方':'常规三方')+' · 申请、逐机构核对签章和最终放行按岗位衔接',async ({page})=>{
    test.setTimeout(85_000);
    const required = high ? policy.highRiskOrgs : policy.requiredOrgs;
    const signatures: {msp:string;actorId:string;at:string;digest:string}[]=[];
    const expiry = new Date(Date.now()+600_000).toISOString();
    const posts:string[]=[];
    let application='', completed=false, batchReview=false;
    let role='pack-release';
    await page.route('**/api/bff/releases',route=>route.fulfill({json:{
      currentPolicy:policy,
      // Send the full list deliberately. A non-participating organization cannot review it.
      releases:application?[{id:application,packId:pack.id,snapshotHash:'fake-snapshot',policyVersion:policy.version,
        requiredOrgs:required,approvals:signatures,state:completed?'COMPLETED':'PENDING',expiresAt:expiry,
        risk:{id:'risk-test',level:high?'HIGH':'LOW',modelVersion:'fixture',issuedAt:pack.updatedAt,expiresAt:expiry}}]:[],
      packs:role==='pack-release'?[{...pack,state:completed?'RELEASED':'ASSEMBLED', releaseBlockers:application?['已有有效审批申请', ...(batchReview?['批次待复检']:[])]:[]}]:[],
    }}));
    await page.route('**/api/bff/releases?review=*',route=>route.fulfill({json:{
      checkedAt:pack.updatedAt,sameSnapshot:true,samePolicy:true,boundToRequest:true,validTime:true,signature:'verified',
      evidenceDigest:'verified',packReady:true,releaseWindowOpen:true,policyOrgsMatch:true,qualityIssues:[],components:[],
      missingOrgs:required.filter(org=>!signatures.some(a=>a.msp===org)),
    }}));
    await page.route('**/api/bff/release-request',route=>{
      const body:Command=route.request().postDataJSON();
      if (body.expectedActor!=='pack-release'||role!==body.expectedActor||body.packId!==pack.id||!body.id||application) return route.abort();
      application=body.id;
      posts.push(role);
      return receipt(route,body,'test-request');
    });
    await page.route('**/api/bff/commands/*',route=>{
      const body:Command=route.request().postDataJSON();
      if (body.expectedActor!==role||body.data?.id!==application) return route.abort();
      const org=parties[admins.indexOf(role.split('-')[0])];
      if (role.endsWith('-approver')&&route.request().url().endsWith('/release-approvals')&&required.includes(org)&&!signatures.some(a=>a.msp===org)){
        signatures.push({msp:org,actorId:role,digest:'test-digest',at:pack.updatedAt});
      } else if (role==='pack-release' && route.request().url().endsWith('/release-finalizations') && signatures.length===required.length){
        completed=true;
      } else return route.abort();
      posts.push(role);
      return receipt(route,body,'test-'+role);
    });
    await openAs(page,role,'/approvals');
    const task=page.locator('.approval-record');
    const finalize=page.getByRole('button',{name:'执行最终放行'});
    await page.locator('.task-compose > summary').click();
    await page.getByRole('button',{name:'签发凭证并提交申请'}).click();
    await expect(task).toHaveCount(1);
    await expect(finalize).toHaveCount(0);
    for(const [index,org] of parties.entries()){
      role=admins[index]+'-approver';
      await openAs(page,role,'/approvals');
      await expect(page.locator('#approval-inbox')).toBeVisible();
      await expect(page.locator('#release-pack')).toHaveCount(0);
      await expect(finalize).toHaveCount(0);
      if (!required.includes(org)) {
        await expect(task).toHaveCount(0);
        continue;
      }
      await task.getByRole('button',{name:'核对放行依据'}).click();
      const drawer=page.getByRole('dialog');
      await expect(drawer).toContainText('当前检查未发现阻断');
      await page.keyboard.press('Escape');
      const approve=task.getByRole('button',{name:'以 '+role+' 批准'});
      await approve.click();
      await expect(task.locator('[data-signed=true]')).toHaveCount(index+1);
      await expect(approve).toHaveCount(0);
      await page.reload();
      await expect(task.locator('[data-signed=true]')).toHaveCount(index+1);
      await expect(approve).toHaveCount(0);
    }
    role='pack-release';
    batchReview=high;
    await openAs(page,role,'/approvals');
    if (high) {
      await expect(task).toContainText('批次待复检');
      await expect(finalize).toHaveCount(0);
      batchReview=false;
      await page.reload();
    }
    await finalize.click();
    await expect(task).toHaveAttribute('data-status','COMPLETED');
    await page.reload();
    await expect(task).toContainText('已批准放行');
    await expect(finalize).toHaveCount(0);
    expect(posts).toEqual(['pack-release',...admins.slice(0,required.length).map(org=>org+'-approver'),'pack-release']);
  });
}

test('同一个包从装车到回收，四岗按当前持有方和步骤交接，签收不等于提交',async ({page})=>{
  test.setTimeout(85_000);
  const asset = {...pack,state:'RELEASED',statusLabel:'已放行'};
  let current='pack-operator';
  const handoff: Record<string,string|number>={};
  const posts:string[]=[];
  const digest='b'.repeat(64);
  const identity='/identity?code='+asset.code;
  const event=page.locator('#lifecycle-event-select');
  const button=(name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'});
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[asset]}}));
  await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{codeValid:true,rawCode:asset.code,registered:true,
    battery:asset,history:[],inspections:[],edges:[],corrections:[],health:{allowed:false,status:403}}}));
  await page.route('**/api/bff/transfers',route=>route.fulfill({json:{
    packs:[asset],
    transfers:handoff.id?[{...handoff,pack:asset}]:[],
  }}));
  const stages = [
    ['pack-operator','installations','INSTALLED','installedAt'],
    ['pack-operator','first-use','IN_USE','firstUseAt'],
    ['pack-operator','retirements','RETIRED','retiredAt'],
    ['pack-custodian','transfer-drafts','CREATED','createdTx'],
    ['pack-custodian','transfer-dispatches','SENT','sentTx'],
    ['recycle-custodian','transfer-acceptances','ACCEPTED','acceptedTx'],
    ['recycle-custodian','transfer-commits','COMMITTED','committedTx'],
    ['recycle-recycler','recycling-receipts','RECEIVED_FOR_RECYCLING','recyclingReceivedAt'],
    ['recycle-recycler','scrap-confirmations','PROCESSED','scrappedAt'],
  ];
  await page.route('**/api/bff/commands/*',route=>{
    const body:Command=route.request().postDataJSON();
    const [actor,op,state,field]=stages[posts.length]??[];
    if(!op||!route.request().url().endsWith('/'+op)||actor!==current||actor!==body.expectedActor) return route.abort();
    const txId='fixture-'+op;
    if(op.startsWith('transfer-')){
      if(op==='transfer-drafts'){
        if(body.data?.packId!==asset.id||body.data.toMSP!=='RecycleOrgMSP'||body.data.receiptHash!==digest)return route.abort();
        Object.assign(handoff,body.data,{fromMSP:'PackOrgMSP',senderId:actor,assetVersion:asset.version});
      } else if(body.data?.id!==handoff.id) return route.abort();
      if(op==='transfer-acceptances'&&body.data?.receiptHash!==digest)return route.abort();
      if(op==='transfer-commits'){
        asset.holderMSP='RecycleOrgMSP';
        asset.version++;
      }
      Object.assign(handoff,{state,txId,[field]:txId});
    }else{
      if(body.data?.assetId!==asset.id)return route.abort();
      Object.assign(asset,{[field]:'2025-01-'+String(posts.length+1).padStart(2,'0')+'T00:00:00Z',state,statusLabel:state,
        version:asset.version+1,txId,scrapped:state==='PROCESSED'});
    }
    posts.push(op);
    return receipt(route,body,txId);
  });
  await openAs(page,current,identity);
  for(const [index,expected] of [
    ['installations','retirements'], ['first-use','retirements'], ['retirements'],
  ].entries()){
    await expect(event).toHaveValue(expected[0]);
    expect(await event.locator('option').evaluateAll(els=>els.map(el=>(el as HTMLOptionElement).value))).toEqual(expected);
    await button(/以 pack-operator 提交事件/).click();
    await expect.poll(()=>posts.length).toBe(index+1);
  }
  await expect(event).toHaveCount(0);
  await page.goto('/transfers');
  await expect(button('刷新交接单')).toBeVisible();
  await expect(page.locator('#transfer-pack-select')).toHaveCount(0);
  current='pack-custodian';
  await openAs(page,current,'/transfers');
  await page.locator('.task-compose > summary').click();
  await expect(page.getByLabel('目标接收机构').locator('option')).toHaveCount(1);
  await expect(page.getByLabel('目标接收机构')).toHaveValue('RecycleOrgMSP');
  await page.getByLabel('发出凭证 SHA-256').fill(digest);
  await button('创建交接单').click();
  await button('发出交接单').click();
  await expect(page.getByText('待签收 (SENT)',{exact:true})).toBeVisible();
  await expect(button('签收凭证')).toHaveCount(0);
  current='recycle-recycler';
  await openAs(page,current,identity);
  await expect(page.locator('#id-summary')).toBeVisible();
  await expect(event).toHaveCount(0);
  current='recycle-custodian';
  await openAs(page,current,'/transfers');
  await page.getByLabel('所收凭证 SHA-256').fill(digest);
  await button('签收凭证').click();
  await expect(button('提交持有权变更')).toBeEnabled();
  expect(asset.holderMSP).toBe('PackOrgMSP');
  await page.reload();
  await button('提交持有权变更').click();
  await expect(page.getByText('已完成 (COMMITTED)',{exact:true})).toBeVisible();
  expect(asset.holderMSP).toBe('RecycleOrgMSP');
  current='recycle-recycler';
  await openAs(page,current,identity);
  await expect(event).toHaveValue('recycling-receipts');
  await expect(event.locator('option')).toHaveCount(1);
  await button(/以 recycle-recycler 提交事件/).click();
  await expect(event).toHaveValue('scrap-confirmations');
  await expect(event.locator('option')).toHaveCount(1);
  await button(/以 recycle-recycler 提交事件/).click();
  await button(/再次点击确认正式报废/).click();
  await expect(page.locator('#id-lifecycle [aria-current=step]')).toContainText('报废确认');
  await page.reload();
  await expect(page.locator('#id-summary')).toBeVisible();
  await expect(event).toHaveCount(0);
  await expect(button(/提交事件|合规转梯次/)).toHaveCount(0);
  expect(posts).toEqual(stages.map(stage=>stage[1]));
});

test('质检台账根据报告持有机构和授权时限呈现读取与撤回操作', async ({page})=>{
  const stamp='2026-01-01T00:00:00Z';
  await page.clock.install({time:new Date(stamp)});
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  const reports=[
    {id:'mine', ownerMSP:'LabOrgMSP',grants:[]},
    {id:'expired',ownerMSP:'LabOrgMSP',grants:[{granteeMSP:'LabOrgMSP',expiresAt:stamp}]},
    {id:'revoked',ownerMSP:'LabOrgMSP',grants:[{granteeMSP:'LabOrgMSP',revokedAt:stamp}]},
    {id:'unrelated',ownerMSP:'CellOrgMSP',grants:[]},
    {id:'valid',ownerMSP:'LabOrgMSP',grants:[{granteeMSP:'LabOrgMSP',expiresAt:'2026-01-01T00:00:04Z'}]},
  ].map(r=>({...r,assetId:pack.id,version:1}));
  await page.route('**/api/bff/assets',route=>route.fulfill({json:{assets:[pack]}}));
  await page.route('**/api/bff/batches',route=>route.fulfill({json:{batches:[]}}));
  await page.route('**/api/bff/inspections',route=>route.fulfill({json:{
    measurements:[],riskReady:false,reports,
    inspections:reports.map(r=>({...r,result:'QC_PASSED',reportHash:'fake-hash',signerMSP:r.ownerMSP,at:stamp})),
  }}));
  let target='';
  await page.route('**/api/bff/reports/mine/revoke',r=>{
    target=r.request().postDataJSON().granteeMSP;
    return r.fulfill({json:{revoked:true}});
  });
  const row=(key:string)=>page.locator('#inspection-ledger [data-row-key="'+key+'"]');
  const decrypt=(key:string)=>row(key).getByRole('button',{name:'解密读取'});
  await openAs(page,'lab-inspector','/inspections');
  await expect(decrypt('mine')).toBeVisible();
  for(const id of ['unrelated','expired','revoked']){
    await expect(row(id)).toBeVisible();
    await expect(decrypt(id)).toHaveCount(0);
  }
  await expect(decrypt('valid')).toBeVisible();
  await page.clock.fastForward(5000);
  await expect(decrypt('valid')).toHaveCount(0);
  await row('mine').getByRole('button',{name:/撤回 PACK/}).click();
  expect(target).toBe('');
  await row('mine').getByRole('button',{name:'确认撤权？'}).click();
  await expect.poll(()=>target).toBe('PackOrgMSP');
  await openAs(page,'lab-auditor','/inspections');
  await expect(decrypt('mine')).toBeVisible();
  await expect(page.getByRole('button',{name:/撤回|签发检测报告|签名 CSV/})).toHaveCount(0);
});

test('装配企业建档员分开注册模组与整包，每次按新码回读并在刷新后保留', async ({page}) => {
  const rows: (typeof pack)[] = [];
  const requests: Command[] = [];
  await page.route('**/api/bff/assets', route => route.fulfill({json:{assets:rows}}));
  await page.route('**/api/bff/battery?*', route => {
    const rawCode = new URL(route.request().url()).searchParams.get('code');
    const battery = rows.find(row => row.code === rawCode);
    return route.fulfill({json:{rawCode, battery, registered:!!battery, codeValid:true,
      history:[], inspections:[], edges:[], corrections:[]}});
  });
  await page.route('**/api/bff/commands/assets', route => {
    const body: Command = route.request().postDataJSON();
    requests.push(body);
    if (body.expectedActor !== 'pack-manufacturer' || !body.data || body.data.batchId || !/^DMA[MP]/.test(body.data.code))
      return route.abort();
    const {id,code} = body.data;
    rows.push({...pack,id,code,type:code[3] === 'M' ? 'MODULE' : 'PACK',
      state:'REGISTERED',statusLabel:'已登记',inspectionVersion:0,version:1,quality:'NOT_TESTED'});
    return receipt(route, body, 'test-' + id);
  });
  await openAs(page, 'pack-manufacturer', '/identity');
  for (const [kind,prefix] of [['MODULE','DMAM'],['PACK','DMAP']] as const) {
    await page.getByRole('button',{name:'模组与电池包建档'}).click();
    await expect(page.locator('#reg-batch-id, #reg-kind option[value="CELL"]')).toHaveCount(0);
    await page.locator('#reg-kind').selectOption(kind);
    const code = await page.locator('#reg-code').inputValue();
    expect(code).toHaveLength(24);
    expect(code.slice(0,4)).toBe(prefix);
    const save = page.getByRole('button',{name:/写入 24 位标准/});
    await page.locator('#reg-code').fill('SMAC'+code.slice(4));
    await expect(save).toBeDisabled();
    await page.locator('#reg-code').fill(code);
    await save.click();
    await expect(page.getByText(/24 位编码建档成功/)).toBeVisible();
    await page.getByRole('button',{name:'关闭抽屉'}).click();
    await expect(page.getByText(/新建资产已同步到台账/)).toBeVisible();
    await expect(page).toHaveURL(new RegExp('code='+code));
    await page.reload();
    await expect(page.locator('#id-summary h2')).toHaveText(rows.at(-1)!.id);
  }
  expect(rows.map(r=>r.type)).toEqual(['MODULE','PACK']);
  expect(requests).toHaveLength(2);
  expect(new Set(requests.map(r=>r.requestId)).size).toBe(2);
});

test('建档回执已确认后限流只重读档案和台账，不重发交易', async ({page}) => {
  const writes: Command[] = [];
  const reads = {assets:0, battery:0};
  const limit = {status:429, headers:{'Retry-After':'1'}, json:{code:'RATE_LIMITED'}};
  let row = pack;
  await page.route('**/api/bff/assets', route => {
    if (!writes.length) return route.fulfill({json:{assets:[]}});
    if (++reads.assets === 1) return route.fulfill(limit);
    return route.fulfill({json:{assets:[row]}});
  });
  await page.route('**/api/bff/battery?*', route => {
    if (++reads.battery === 1) return route.fulfill(limit);
    return route.fulfill({json:{codeValid:true, registered:true, rawCode:row.code, battery:row}});
  });
  await page.route('**/api/bff/commands/assets', route => {
    const body: Command = route.request().postDataJSON();
    writes.push(body);
    row = {...pack,id:body.data!.id,code:body.data!.code,state:'REGISTERED',version:1};
    return receipt(route,body,'test-confirmed');
  });
  await openAs(page,'pack-manufacturer','/identity');
  await page.getByRole('button',{name:'模组与电池包建档'}).click();
  await page.locator('#reg-kind').selectOption('PACK');
  await page.getByRole('button',{name:/写入 24 位标准/}).click();
  await expect(page.getByRole('button',{name:'此编码已建档'})).toBeDisabled();
  await page.getByRole('button',{name:'关闭抽屉'}).click();
  await expect(page.locator('#id-summary h2')).toHaveText(row.id);
  await expect(page.getByText('新建资产已同步到台账。')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(reads).toEqual({assets:2,battery:2});
});

test('缺少 Web Crypto 时交接单可生成摘要并按原始文件字节计算 SHA-256',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(crypto,'subtle',{value:undefined}));
  await page.route('**/api/bff/transfers',r=>r.fulfill({json:{transfers:[],packs:[pack]}}));
  await openAs(page,'pack-custodian','/transfers');
  const form=page.locator('.task-compose');
  await form.locator('summary').click();
  const input=form.getByLabel('发出凭证 SHA-256');
  await form.getByRole('button',{name:'系统自动生成'}).click();
  await expect(input).toHaveValue(/^[a-f0-9]{64}$/);
  for(const buffer of [Buffer.alloc(0),Buffer.from('仿真交接单'),Buffer.from([0,128,255,13,0,10])]){
    await form.locator('input[type=file]').setInputFiles({name:'fixture.bin',mimeType:'application/octet-stream',buffer});
    await expect(input).toHaveValue(createHash('sha256').update(buffer).digest('hex'));
  }
  await expect(form.getByRole('button',{name:'创建交接单'})).toBeEnabled();
});

test('管理员与数字档案共用原码和梯次码查询边界',()=>{
  for(const suffix of ['', 'T1', 'T01', 't9ab123']){
    expect(isBatteryLookupCode('  '+pack.code.toLowerCase()+suffix+' ')).toBe(true);
  }
  for(const suffix of ['T', 'T1234567', 'X01', 'T-1', ' T1', 'T注']){
    expect(isBatteryLookupCode(pack.code+suffix)).toBe(false);
  }
  expect(isBatteryLookupCode(pack.code.slice(1))).toBe(false);
});

test('检测员初检不合格，独立复检员提议，检测员复检合格后回读新版本', async ({page}) => {
  const sample = {...pack, inspectionVersion:0, quality:'NOT_TESTED', retestPending:false};
  let proposal: {version:number;proposedTx:string;proposer:string}|null = null;
  const operations:string[] = [];
  await page.route('**/api/bff/assets', r => r.fulfill({json:{assets:[sample]}}));
  await page.route('**/api/bff/batches', r => r.fulfill({json:{batches:[]}}));
  await page.route('**/api/bff/inspections?subject=*', r => r.fulfill({json:{state:sample,reports:[],retests:[],proposal}}));
  await page.route('**/api/bff/commands/retest-proposals', r => {
    const body = r.request().postDataJSON();
    if (proposal || body.expectedActor !== 'lab-auditor' || body.data.subject !== sample.id ||
      body.data.version !== 1 || sample.inspectionVersion !== 1 || !body.autoHashes.reasonHash) return r.abort();
    proposal = {version:1, proposedTx:'test-proposal', proposer:'lab-auditor'};
    sample.retestPending = true;
    operations.push('proposal');
    return receipt(r, body, 'test-proposal');
  });
  await page.route('**/api/bff/inspections', r => {
    if (r.request().method()==='GET') return r.fulfill({json:{measurements:[],reports:[],inspections:[]}});
    const body=r.request().postDataJSON();
    if (body.expectedActor!=='lab-inspector' || body.assetId!==sample.id ||
      body.expectedVersion!==sample.inspectionVersion || !!body.retest!==!!proposal ||
      body.result!==(proposal ? 'QC_PASSED' : 'QC_REJECTED')) return r.abort();
    sample.inspectionVersion++;
    sample.quality=body.result;
    sample.retestPending=false;
    proposal=null;
    operations.push(body.result);
    return r.fulfill({json:{command:{completed:true, stage:'ledger-verified', requestId:body.requestId,
      txId:'test-conclusion-'+sample.inspectionVersion}}});
  });
  const panel=page.locator('.quality-review');
  const target=panel.getByLabel('质检对象');
  const note=panel.getByLabel('检测说明或复检理由');
  const propose=panel.getByRole('button',{name:'提出复检'});
  await openAs(page,'lab-auditor','/inspections');
  await target.selectOption(sample.id);
  await expect(panel.getByText(/当前 v0/)).toBeVisible();
  await expect(propose).toHaveCount(0);
  await expect(note).toHaveCount(0);
  await openAs(page,'lab-inspector','/inspections');
  await page.locator('#inspect-target').selectOption(sample.id);
  await page.locator('#inspect-result').selectOption('QC_REJECTED');
  await page.getByRole('button',{name:'加密存储并上链签发报告'}).click();
  await expect.poll(()=>sample.inspectionVersion).toBe(1);
  await target.selectOption(sample.id);
  await expect(panel.getByText(/恢复合格/)).toBeVisible();
  await expect(panel.locator('option[value="QC_PASSED"]')).toHaveCount(0);
  await expect(propose).toHaveCount(0);

  await openAs(page,'lab-auditor','/inspections');
  await target.selectOption(sample.id);
  await note.fill('隔离样本二次核对');
  await propose.click();
  await expect(panel.getByText(/待独立复检/)).toBeVisible();
  await expect(propose).toHaveCount(0);
  await expect(panel.getByRole('button',{name:/签发/})).toHaveCount(0);
  await openAs(page,'lab-inspector','/inspections');
  await target.selectOption(sample.id);
  await panel.getByRole('combobox',{name:'检测结论'}).selectOption('QC_PASSED');
  await note.fill('复检符合要求');
  await panel.getByRole('button',{name:'独立签发复检'}).click();
  await expect(panel.getByText(/当前 v2/)).toBeVisible();
  await page.reload();
  await target.selectOption(sample.id);
  await expect(panel.getByText(/当前 v2 · QC_PASSED/)).toBeVisible();
  await expect(panel.getByText(/待独立复检/)).toHaveCount(0);
  expect(operations).toEqual(['QC_REJECTED','proposal','QC_PASSED']);
});

test('电芯供货到模组再装入整包，只允许本岗对已获授权的组件提交', async ({page}) => {
  const empty = {...pack, state:'REGISTERED', statusLabel:'已登记', assemblyVersion:0,
    children:[] as string[], parentId:'', supplyParentId:null as string|null};
  const cell = {...empty, id:'unit-01',code:'SMACB010000001E110000201',type:'CELL',makerMSP:'CellOrgMSP', holderMSP:'CellOrgMSP'};
  const moduleItem = {...empty,id:'module-01',code:'DMAMB010000001E110000202',type:'MODULE'};
  const whole = {...empty};
  const other = {...cell,id:'unit-02',code:'SMACB010000001E110000203'};
  const items = [whole,moduleItem,cell,other];
  const submitted: string[] = [];
  await page.route('**/api/bff/assets', r => r.fulfill({json:{assets:items,indexedBlock:'4'}}));
  await page.route('**/api/bff/batches', r => r.fulfill({json:{batches:[]}}));
  await page.route('**/api/bff/commands/assembly-authorizations', r => {
    const body=r.request().postDataJSON();
    if(body.expectedActor!=='cell-manufacturer'||body.data.childId!==cell.id||body.data.parentId!==moduleItem.id) return r.abort();
    cell.supplyParentId=moduleItem.id;
    submitted.push('supply');
    return receipt(r,body,'test-supply');
  });
  await page.route('**/api/bff/commands/assembly', r => {
    const body=r.request().postDataJSON();
    const {parentId,children,revision}=body.data;
    const target=parentId===moduleItem.id?moduleItem:whole;
    const child=target===moduleItem ? cell : moduleItem;
    if(body.expectedActor!=='pack-assembler'||parentId!==target.id||children.length!==1||
      children[0]!==child.id||revision!==target.assemblyVersion+1||child.parentId||
      (child===cell&&child.supplyParentId!==parentId))return r.abort();
    target.assemblyVersion=revision;
    target.children=children;
    target.state='ASSEMBLED';
    child.parentId=parentId;
    submitted.push(parentId);
    return receipt(r,body,'test-'+parentId);
  });
  const drawer=page.getByRole('dialog');
  const assemble=page.getByRole('button',{name:'装配清单'});
  const authorize=page.getByRole('button',{name:'电芯供货授权'});
  const selectParent=drawer.getByRole('combobox',{name:'目标模组或 PACK'});
  const item=(id:string)=>drawer.locator('[data-asset="'+id+'"] input');

  await openAs(page,'pack-assembler','/trace');
  await assemble.click();
  await selectParent.selectOption(moduleItem.id);
  await expect(item(cell.id)).toHaveCount(0);
  await expect(drawer.getByRole('button',{name:'提交清单变更'})).toBeDisabled();
  await openAs(page,'cell-manufacturer','/trace');
  await expect(assemble).toHaveCount(0);
  await authorize.click();
  await item(cell.id).check();
  await drawer.getByRole('button',{name:'授权所选电芯'}).click();
  await expect(drawer).toContainText(cell.id+' · 账本已核验');
  await expect(item(cell.id)).toHaveCount(0);
  await openAs(page,'pack-assembler','/trace');
  await expect(authorize).toHaveCount(0);
  await assemble.click();
  for(const [parent,component] of [[moduleItem,cell],[whole,moduleItem]]) {
    await selectParent.selectOption(parent.id);
    await expect(item(other.id)).toHaveCount(0);
    await item(component.id).check();
    await drawer.getByRole('button',{name:'提交清单变更'}).click();
    await expect(drawer).toContainText(parent.id+' · 账本已核验');
    await expect(item(component.id)).toHaveCount(0);
  }
  await page.reload();
  await assemble.click();
  await expect(selectParent.locator('option')).toHaveText([whole.id+' · PACK · v1']);
  await expect(drawer).toContainText(moduleItem.id);
  expect(submitted).toEqual(['supply',moduleItem.id,whole.id]);
});

test('扫码记录授权变化后隐藏旧记录和登记入口，保留查码', async ({page}) => {
  let canRead=true;
  await page.route('**/api/bff/assets', r=>r.fulfill({json:{assets:[pack]}}));
  await page.route('**/api/bff/battery?*', r=>r.fulfill({json:{rawCode:pack.code,registered:true,codeValid:true,
    battery:pack,history:[],inspections:[],edges:[],corrections:[]}}));
  await page.route('**/api/bff/scans**', r=>r.request().method()==='GET' && canRead
    ? r.fulfill({json:[{site:'测试站点',observedAt:pack.updatedAt,previousSite:null,previousAt:null}]})
    : r.fulfill({status:403,json:{code:'FORBIDDEN'}}));
  await openAs(page,'pack-custodian','/identity');
  const scan=page.locator('details').filter({hasText:'标签扫码站点记录与异地冲突监测'});
  await scan.locator('summary').click();
  await expect(scan).toContainText('测试站点');
  const record=scan.getByRole('button',{name:'登记本站扫码'});
  await record.click();
  await expect(record).toHaveCount(0);
  await expect(page.getByLabel('扫码时登记本站')).toHaveCount(0);
  await expect(scan).toContainText('测试站点');
  canRead=false;
  await scan.locator('summary').click();
  await expect(scan).toHaveJSProperty('open',false);
  await scan.locator('summary').click();
  await expect(scan).toHaveCount(0);
  await expect(page.getByLabel('电池编码',{exact:true})).toHaveValue(pack.code);
});

test('授权变化后刷新，质检、交接和审批清除旧操作与可见记录，临时故障可重试',async({page})=>{
  let status=200;
  const load=(route:Route,json:object)=>status===200 ? route.fulfill({json}) : route.fulfill({status,json:{}});
  await page.route('**/api/bff/assets', r=>r.fulfill({json:{assets:[pack]}}));
  await page.route('**/api/bff/batches', r=>r.fulfill({json:{batches:[]}}));
  await page.route('**/api/bff/inspections', r=>load(r,{measurements:[],reports:[],inspections:[]}));
  await page.route('**/api/bff/transfers',r=>load(r,{transfers:[],packs:[pack]}));
  await page.route('**/api/bff/releases',r=>load(r,{currentPolicy:policy,releases:[],packs:[pack]}));
  for (const [actor,path,selector,refresh] of [
    ['lab-inspector','/inspections','#inspect-target','刷新'],
    ['pack-custodian','/transfers','#transfer-pack-select','刷新交接单'],
    ['pack-release','/approvals','#release-pack','刷新'],
  ]){
    await openAs(page,actor,path);
    const field=page.locator(selector);
    await expect(field).toHaveCount(1);
    const reload=page.getByRole('button',{name:refresh,exact:true});
    status=503;
    await reload.click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(field).toHaveCount(1);
    status=403;
    await reload.click();
    await expect(page.getByText(/访问范围已变化/)).toBeVisible();
    await expect(field).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(pack.id);
    await expect(page.getByText(/上次成功加载的记录/)).toHaveCount(0);
    status=200;
    await page.getByRole('button',{name:'重试加载'}).click();
    await expect(field).toHaveCount(1);
  }
});

test('回收处理员选择梯次利用时撤销报废确认，旧摘要不得覆盖新输入，新旧码双向查档',async({page})=>{
  const origin={...pack,id:'p'.repeat(96),holderMSP:'RecycleOrgMSP',state:'RECEIVED_FOR_RECYCLING',
    statusLabel:'已回收入库',retiredAt:'2025-02-03T10:00:00Z',recyclingReceivedAt:'2025-02-03T10:30:00Z',
    echelonCode:'',echelonAssetId:''};
  const next={...pack,code:origin.code+'T01',id:'',state:'REGISTERED',holderMSP:'RecycleOrgMSP',originCode:origin.code,
    originAssetId:origin.id,quality:'NOT_TESTED',statusLabel:'已建档'};
  const commands:string[]=[];
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:next.id?[origin,next]:[origin]}}));
  await page.route('**/api/bff/battery?*',r=>{
    const code=new URL(r.request().url()).searchParams.get('code');
    const battery=code===origin.code ? origin : next;
    return r.fulfill({json:{rawCode:code,registered:true,codeValid:true,battery,history:[],inspections:[],edges:[],corrections:[]}});
  });
  await page.route('**/api/bff/commands/*',r=>{
    const body=r.request().postDataJSON(),data=body.data;
    commands.push(new URL(r.request().url()).pathname.split('/').at(-1)!);
    if(body.expectedActor!=='recycle-recycler' || next.id || data.originAssetId!==origin.id ||
      data.id.length>96 || data.model!=='储能-01'|| data.reportHash!=='a'.repeat(64) || data.code!==next.code)return r.abort();
    next.id=data.id;
    origin.state='PROCESSED';
    origin.statusLabel='已转梯次利用';
    origin.echelonCode=next.code;
    origin.echelonAssetId=next.id;
    return receipt(r,body,'test-registered-reuse');
  });
  // Keep this file calculation pending until after a manual edit.
  await page.addInitScript(()=>{
    const pending=window as Window & {finishDigest?:()=>void};
    File.prototype.arrayBuffer=()=>new Promise<ArrayBuffer>(resolve=>{
      pending.finishDigest=()=>resolve(new Uint8Array([1,2,3]).buffer);
    });
  });
  await openAs(page,'recycle-recycler','/identity?code='+origin.code);
  const register=page.getByRole('button',{name:'登记梯次利用新码'});
  const scrap=page.getByRole('button',{name:/再次点击确认正式报废/});
  const event=page.getByRole('button',{name:/以 recycle-recycler 提交事件/});
  await event.click();
  await expect(scrap).toBeVisible();
  await register.click();
  await expect(scrap).toHaveCount(0);
  await page.getByRole('button',{name:'收起登记'}).click();
  await expect(event).toBeVisible();
  await register.click();
  const form=page.locator('form').filter({hasText:'拟生成梯次编码'});
  await form.getByLabel('文件计算').setInputFiles({name:'test.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')});
  await expect(form.getByText('正在计算报告摘要…')).toBeVisible();
  const hash=form.getByLabel('梯次检测评估报告 SHA-256');
  await hash.fill('A'.repeat(64));
  await page.evaluate(()=>{
    const {finishDigest}=window as Window & {finishDigest?:()=>void};
    if (!finishDigest) throw new Error('没有等待中的报告摘要');
    finishDigest();
  });
  const submit=form.getByRole('button',{name:'提交梯次利用新旧码关联'});
  await form.getByLabel('梯次重组型号').fill('电'.repeat(22));
  await expect(form.getByText(/不能超过 64 字节/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(hash).toHaveValue('A'.repeat(64));
  await form.getByLabel('梯次重组型号').fill('储能-01');
  await submit.click();
  await expect(page).toHaveURL(new RegExp('code='+next.code+'$'));
  await expect(page.getByText(/当前为梯次利用重组电池/)).toBeVisible();
  await page.getByRole('button',{name:origin.code,exact:true}).click();
  await expect(page.getByText(/已合规转入梯次利用/)).toBeVisible();
  await expect(register).toHaveCount(0);
  await expect(page.locator('#lifecycle-event-select')).toHaveCount(0);
  await page.getByRole('button',{name:next.code,exact:true}).click();
  await page.reload();
  await expect(page.locator('#id-summary h2')).toHaveText(next.id);
  expect(commands).toEqual(['echelon-assets']);
});

test('日期更正缺少必需的独立复核岗位时保留历史，不生成悬空待办',async ({page})=>{
  const asset={...pack,state:'IN_USE',installedAt:'2025-01-01T00:00:00Z',firstUseAt:'2025-01-02T00:00:00Z'};
  let enabled=false;
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[asset]}}));
  await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{
    codeValid:true,registered:true,rawCode:pack.code,battery:asset,correctionReviewAvailable:enabled,
    history:[],edges:[],inspections:[],corrections:[{id:'previous',field:'firstUseAt',state:'APPLIED'}],
  }}));
  await openAs(page,'pack-operator','/identity');
  const tab=page.locator('#id-records').getByRole('button',{name:/日期更正/});
  const apply=page.getByRole('button',{name:'发起日期更正申请'});
  await tab.click();
  await expect(page.getByText(/尚未全部开通独立复核/)).toBeVisible();
  await expect(page.getByText('previous · firstUseAt')).toBeVisible();
  await expect(apply).toHaveCount(0);
  enabled=true;
  await page.reload();
  await tab.click();
  await expect(apply).toBeVisible();
});

test('原申请岗仅在日期原值、资产、策略、审批和时限都有效时可以应用更正', async ({page})=>{
  const original='2025-01-05T00:00:00Z', corrected='2025-01-06T00:00:00Z';
  const asset={...pack, state:'IN_USE', statusLabel:'使用中', installedAt:'2025-01-01T00:00:00Z', firstUseAt:original};
  let policyVersion:number|null=2;
  let requested='', applied='';
  const corrections:{id:string;state:string;approvals:{msp:string}[];[key:string]:unknown}[]=[];
  const make=(id:string)=>({
    id, field:'firstUseAt', state:'PENDING', oldValue:original, newValue:corrected,
    requiredOrgs:['PackOrgMSP','LabOrgMSP'], approvals:[{msp:'PackOrgMSP'},{msp:'LabOrgMSP'}],
    proposerMSP:'PackOrgMSP', proposerRole:'operator', policyVersion:2, assetVersion:3,
    expiresAt:new Date(Date.now()+3600000).toISOString(),
  });
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[asset]}}));
  await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{rawCode:pack.code,battery:asset,
    history:[],registered:true,codeValid:true,inspections:[],edges:[],corrections,correctionPolicyVersion:policyVersion}}));
  await page.route('**/api/bff/commands/lifecycle-corrections',r=>{
    const body=r.request().postDataJSON();
    if(body.expectedActor!=='pack-operator'||body.data.assetId!==asset.id||body.data.assetVersion!==asset.version||
      body.data.field!=='firstUseAt'||body.data.newValue!==corrected||requested)return r.abort();
    requested=body.data.id;
    corrections.push({...make(requested),approvals:[]});
    return receipt(r,body,'test-proposed');
  });
  await page.route('**/api/bff/commands/lifecycle-correction-applications',r=>{
    const body=r.request().postDataJSON();
    if(applied || body.expectedActor!=='pack-operator' || body.data.id!==requested || policyVersion!==2)return r.abort();
    applied=body.data.id;
    corrections[0].state='APPLIED';
    asset.firstUseAt=corrected;
    asset.version++;
    return receipt(r,body,'test-applied');
  });
  const selectTab=()=>page.locator('#id-records').getByRole('button',{name:/日期更正 \(/}).click();
  const apply=page.getByRole('button',{name:'应用生效'});
  await openAs(page,'pack-operator','/identity?code='+asset.code);
  await selectTab();
  await page.getByLabel('更正字段').selectOption('firstUseAt');
  await page.getByLabel('拟更正日期').fill(corrected);
  await page.getByLabel('更正原因').fill('复核时间登记');
  await page.getByLabel(/业务凭证引用/).fill('test-record');
  await page.getByRole('button',{name:'发起日期更正申请'}).click();
  await expect(page.getByText(/审批进度 0\/2/)).toBeVisible();
  await expect(apply).toHaveCount(0);
  corrections[0]=make(requested);
  corrections.push({...make('previous-policy'),policyVersion:1}, {...make('changed-value'),oldValue:'2025-01-04T00:00:00Z'},
    {...make('expired'),expiresAt:'2022-01-01T00:00:00Z'}, {...make('wrong-role'),proposerRole:'recycler'},
    {...make('old-version'),assetVersion:2}, {...make('wrong-org'),proposerMSP:'CellOrgMSP'});
  policyVersion=null;
  await page.reload();
  await selectTab();
  await expect(apply).toHaveCount(0);
  policyVersion=2;
  await page.getByRole('button',{name:'重新核对策略'}).click();
  await expect(page.getByText(/策略已换版，原申请仅供核对/)).toBeVisible();
  await expect(apply).toHaveCount(1);
  await apply.click();
  await expect(page.locator('#id-records')).toContainText('APPLIED');
  await expect(apply).toHaveCount(0);
  await page.reload();
  await selectTab();
  await expect(page.locator('#id-records')).toContainText('APPLIED');
  await expect(apply).toHaveCount(0);
  expect(applied).toBe(requested);
  expect(asset.firstUseAt).toBe(corrected);
});

test('持有方从质检版本按需读取模拟报告，撤权、失配和授权到期都不留正文',async ({page})=>{
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  const asset={...pack,inspectionVersion:5};
  const row={assetId:asset.id,result:'QC_PASSED',signerMSP:'LabOrgMSP',at:pack.updatedAt,
    reportHash:'f'.repeat(64),sourceHash:'a'.repeat(64),txId:'fixture-1'};
  const access={readable:true, expiresAt:null};
  const inspections=[
    {...row,id:'valid-report',version:5,reportAccess:{...access,expiresAt:'2026-01-01T00:01:00Z'}},
    {...row,id:'revoked-after-list',version:4,reportAccess:access},
    {...row,id:'expired-report',version:3,reportAccess:{...access,expiresAt:'2026-01-01T00:00:00Z'}},
    {...row,id:'no-access',version:2,reportAccess:null},
    {...row,id:'legacy-report',version:1},
  ];
  const reads:string[]=[];
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[asset]}}));
  await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{rawCode:asset.code,registered:true,codeValid:true,
    battery:asset,history:[],inspections,edges:[],corrections:[]}}));
  await page.route('**/api/bff/reports/*/content',r=>{
    const id = new URL(r.request().url()).pathname.split('/').at(-2)!;
    reads.push(id);
    if (id==='revoked-after-list') return r.fulfill({status:403,json:{allowed:false}});
    if (reads.length===2)return r.fulfill({json:{allowed:true,reportId:id,
      content:{assetId:'another',version:5,detail:'不得展示的错配数据'}}});
    return r.fulfill({json:{allowed:true,reportId:id,content:{assetId:asset.id,version:5,detail:'模拟报告正文'}}});
  });
  await openAs(page,'pack-operator','/identity?code='+asset.code);
  const tab=page.getByRole('button',{name:/质检版本 \(/});
  const readButtons=page.getByRole('button',{name:/解密读取第/});
  const open=page.getByRole('button',{name:'解密读取第 5 版检测报告'});
  const dialog=page.getByRole('dialog');
  await tab.click();
  await expect(readButtons).toHaveCount(2);
  expect(reads).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'解密读取第 4 版检测报告'}).click();
  await expect(page.getByText('报告读取权限已变化')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(readButtons).toHaveCount(1);
  await page.getByRole('button',{name:/状态变更历史 \(/}).click();
  await tab.click();
  await expect(readButtons).toHaveCount(1);
  await open.click();
  await expect(dialog.getByRole('button',{name:'重试读取'})).toBeVisible();
  await expect(dialog).not.toContainText('不得展示的错配数据');
  await dialog.getByRole('button',{name:'重试读取'}).click();
  await expect(dialog).toContainText('模拟报告正文');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(page.getByText(/模拟报告正文/)).toHaveCount(0);
  await open.click();
  await expect(dialog).toContainText('模拟报告正文');
  await page.clock.fastForward(61000);
  await expect(dialog).toHaveCount(0);
  await expect(readButtons).toHaveCount(0);
  await expect(page.getByText(/模拟报告正文/)).toHaveCount(0);
  expect(reads).toEqual(['revoked-after-list','valid-report','valid-report','valid-report']);
});

test('档案报告入口同时要求当前持有方、支持的岗位与本次资产，未获授权不请求正文',async ({page})=>{
  let assigned=pack.id;
  const reports:string[]=[];
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[pack]}}));
  await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{rawCode:pack.code,registered:true,codeValid:true,
    battery:pack,history:[],edges:[],corrections:[],inspections:[{
      id:'reference',assetId:assigned,version:1,signerMSP:'LabOrgMSP',result:'QC_PASSED',at:pack.updatedAt,
      reportHash:'f'.repeat(64),sourceHash:'a'.repeat(64),txId:'example', reportAccess:{readable:true,expiresAt:null},
    }]}}));
  await page.route('**/api/bff/reports/*/content',r=>{reports.push('unexpected');return r.abort();});
  for (const [name, visible] of [
    ['pack-assembler',false],['pack-release',false],['recycle-custodian',false],['cell-manufacturer',false],
    ['pack-manufacturer',true],['pack-custodian',true],['pack-operator',false],
  ] as const) {
    if (name==='pack-operator') assigned='different-asset';
    await openAs(page,name,'/identity?code='+pack.code);
    await page.getByRole('button',{name:/质检版本 \(/}).click();
    await expect(page.locator('#id-records')).toContainText('reference');
    await expect(page.getByRole('button',{name:/解密读取第/})).toHaveCount(visible ? 1:0);
  }
  expect(reports).toEqual([]);
});
