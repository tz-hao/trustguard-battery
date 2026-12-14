import { expect, test, type Page } from '@playwright/test';

import { testAdminPassword } from './admin-password';

test.beforeEach(({baseURL}) => {
  expect(['localhost','127.0.0.1']).toContain(new URL(baseURL!).hostname);
});
test.afterEach(async ({context}) => {
  await context.request.post('/api/bff/session', {data:{logout:true}});
});
const now = new Date('2026-11-18T02:00:00Z');
const hash = 'a'.repeat(64);
const certificate = (id: string, expiresAt: string, riskExpiresAt: string, state = 'PENDING') => ({
  id, packId: 'test-pack', state, expiresAt,
  requiredOrgs: ['PackOrgMSP'], approvals: [], policyVersion: 1,
  snapshotHash: hash, txId: hash,
  risk: { id: 'risk-test', level: 'LOW', modelVersion: 'test', expiresAt: riskExpiresAt },
});
const approvals = {
  currentPolicy: { version: 1, requiredOrgs: ['PackOrgMSP'], highRiskOrgs: [], simulationOnly: true },
  releases: [
    certificate('release-valid', '2026-11-18T02:05:00Z', '2026-11-18T02:00:02Z'),
    certificate('release-expired', '2026-11-18T01:59:00Z', '2026-11-18T02:05:00Z'),
    certificate('release-completed', '2026-11-18T01:00:00Z', '2026-11-18T01:00:00Z', 'COMPLETED'),
  ],
  packs: [],
};
const audit = { transactions: [], securityLogs: [], auditBatches: [], auditorRoleActive: false, ledgerAudits: [] };

async function stubOverview(page: Page, endpoint: string, responseStatus: number, data: unknown) {
  const management = ['audit','policies','event-cases','investigation-audit'].includes(endpoint);
  test.skip(management && !testAdminPassword(), '本地管理密码未配置');
  const session = await page.request.post(management ? '/api/bff/management-session' : '/api/bff/session', {
    data: management ? {intent:'login', organization:'PackOrgMSP', actorName:'pack-admin', password:testAdminPassword()}
      : {intent:'login', actorName:'pack-approver'},
  });
  expect(session.ok()).toBeTruthy();
  await page.route('**/api/bff/' + endpoint, r => {
    const status = responseStatus;
    return r.fulfill({ status, json: status === 200 ? data : { code: 'RATE_LIMITED' } });
  });
  return (status: number) => { responseStatus = status; };
}

for (const scenario of [
  { path: '/approvals', api: 'releases', payload: approvals, dataText: '审批任务', refresh: '刷新' },
  { path: '/audit', api: 'audit', payload: audit, dataText: '暂无匹配的交易台账记录', refresh: '刷新取证台账' },
]) {
  test(scenario.path + ' distinguishes a rate limit from empty data and retries', async ({ page }) => {
    const setResponse = await stubOverview(page, scenario.api, 429, scenario.payload);
    await page.goto(scenario.path);
    await expect(page.getByRole('alert').getByText(/HTTP 429/)).toBeVisible();
    await expect(page.getByText(scenario.dataText, { exact: true })).toHaveCount(0);
    setResponse(200);
    await page.getByRole('button', { name: '重试加载' }).click();
    await expect(page.getByText(scenario.dataText, { exact: true })).toBeVisible();
    await expect(page.getByRole('alert').getByText(/HTTP 429/)).toHaveCount(0);

    setResponse(429);
    await page.getByRole('button', { name: scenario.refresh, exact: true }).click();
    await expect(page.getByRole('alert').getByText(/上次成功加载的记录/)).toBeVisible();
    await expect(page.getByText(scenario.dataText, { exact: true })).toBeVisible();
    setResponse(200);
    await page.getByRole('button', { name: '重试加载' }).click();
    await expect(page.getByRole('alert').getByText(/HTTP 429/)).toHaveCount(0);
  });
}

test('pending releases expire while open and cannot submit an approval or finalization', async ({ page }) => {
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.valueOf() + 1000));
  await stubOverview(page, 'releases', 200, approvals);
  let requests = 0;
  await page.route('**/api/bff/commands/**', r => {
    requests++;
    return r.abort();
  });
  await page.goto('/approvals');

  const card = (id: string) => page.locator('.approval-record[data-row-key="' + id + '"]');
  const finalize = (id: string) => card(id).getByRole('button', { name: /执行最终放行/ });
  const approve = (id: string) => card(id).getByRole('button', { name: /以 pack-approver 批准/ });
  await expect(finalize('release-valid')).toHaveCount(0);
  await expect(approve('release-valid')).toBeEnabled();
  await expect(card('release-valid')).toContainText('风险凭证剩余有效期');
  await expect(card('release-valid')).toContainText('0分 01秒');
  await expect(finalize('release-expired')).toHaveCount(0);
  await expect(approve('release-expired')).toHaveCount(0);
  await expect(card('release-completed').getByText(/已批准放行/)).toBeVisible();

  await page.clock.fastForward(3000);
  await expect(card('release-valid').getByText('已过期', { exact: true })).toBeVisible();
  await expect(card('release-valid')).not.toContainText('剩余有效期');
  await expect(finalize('release-valid')).toHaveCount(0);
  await expect(approve('release-valid')).toHaveCount(0);
  await card('release-valid').getByRole('button', { name: '核对放行依据' }).click();
  await expect(page.getByText('风险凭证有效期至', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭抽屉' }).click();

  await page.getByRole('button', { name: '待审批', exact: true }).click();
  await expect(page.locator('.work-filter-empty')).toContainText('该筛选条件下暂无放行申请');
  await page.getByRole('button', { name: '已过期', exact: true }).click();
  await expect(card('release-expired')).toBeVisible();
  await expect(card('release-valid')).toBeVisible();
  expect(requests).toBe(0);
});

test('审批时限不明时先核对，历史申请仍可查看机构与签章', async ({page})=>{
  await page.clock.install({time:now});
  const completed = certificate('signed', '2026-11-18T01:00:00Z','2026-11-18T01:00:00Z','COMPLETED');
  await stubOverview(page,'releases',200,{...approvals, releases:[
    certificate('no-risk-date','2026-11-18T02:05:00Z',''),
    certificate('bad-release-date','invalid','2026-11-18T02:05:00Z'),
    {...completed, approvals:[{msp:'PackOrgMSP', at:'2026-11-18T00:59:00Z', digest:hash}]},
  ]});
  await page.goto('/approvals');
  for (const id of ['no-risk-date','bad-release-date']) {
    const item = page.locator('[data-row-key="'+id+'"]');
    await expect(item).toContainText('有效期待核对');
    await expect(item).not.toContainText('NaN');
    await expect(item.getByRole('button',{name:/批准|执行最终放行/})).toHaveCount(0);
  }
  const history=page.locator('[data-row-key="signed"]');
  await expect(history.locator('.approval-signatures')).toBeHidden();
  await history.locator('summary').click();
  await expect(history.locator('[data-signed=true]')).toContainText('PACK 装配企业');
});

test('policy load recovers from a service failure and keeps stale previews read-only', async ({page}) => {
  const payload = {currentPolicy:{...approvals.currentPolicy, releaseSeconds:600, maxRiskSeconds:300},candidates:[],previews:[]};
  const setResponse = await stubOverview(page, 'policies', 503, payload);
  await page.route('**/api/bff/policy-preview', r => r.abort());
  await page.goto('/policies');
  const retry = page.getByRole('button', {name:'重试加载'});
  await expect(page.locator('main').getByRole('alert')).toContainText('记录加载失败');
  setResponse(200);
  await retry.click();
  const preview = page.getByRole('button',{name:'推演合规策略'});
  await expect(preview).toBeEnabled();
  setResponse(503);
  await page.getByRole('button',{name:'刷新策略状态'}).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('上次成功加载的记录');
  await expect(preview).toBeDisabled();
  setResponse(200);
  await retry.click();
  await preview.click();
  await expect(page.getByText(/未收到预演结果/)).toBeVisible();
});

test('an interrupted approval does not report success or a permission error', async ({page}) => {
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.valueOf() + 1000));
  await stubOverview(page, 'releases', 200, approvals);
  let actor = '';
  let requestId = '';
  let attempts = 0;
  await page.route('**/api/bff/commands/**', r => {
    attempts++;
    ({expectedActor: actor, requestId} = r.request().postDataJSON());
    return r.abort();
  });
  await page.goto('/approvals');
  const approve = page.getByRole('button',{name:/以 pack-approver 批准/});
  await approve.click();
  const notice = page.getByRole('alert').filter({hasText:'未收到确定回执'});
  await expect(notice).toBeVisible();
  expect(actor).toBe('pack-approver');
  expect(requestId).toBeTruthy();
  await expect(notice).toContainText(requestId);
  await expect(approve).toBeDisabled();
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await expect(approve).toBeDisabled();
  await notice.getByRole('button',{name:'我已核对结果'}).click();
  await expect(approve).toBeEnabled();
  expect(attempts).toBe(1);
});

test('办理台账刷新失败或排序变化不丢草稿，依据变动须重新选择', async ({page}) => {
  const owner = 'PackOrgMSP', reviewer = 'LabOrgMSP';
  const items = Array.from({length:9},(_,i)=>({
    id:(i+1).toString().repeat(64),owner,reviewer,label:'待办 '+(i+1),kind:'risk',stage:'following',ref:'demo-'+i,
  }));
  const setResponse = await stubOverview(page,'event-cases',200,{items});
  let reference = 'source-1';
  await page.route('**/api/bff/event-cases?event=*', r => {
    const id = new URL(r.request().url()).searchParams.get('event');
    return r.fulfill({json:{
      record:{event:{...items.find(item=>item.id===id),state:'high',org:owner},owner,reviewer,revision:1,stage:'following',entries:[]},
      references:[{key:reference,label:'凭证编号',reference}],actions:['submit'],orgs:[owner,reviewer],owner,links:[],
    }});
  });
  const writes:string[] = [];
  await page.route('**/api/bff/event-cases',r=>{
    if (r.request().method()==='GET') return r.fallback();
    writes.push(r.request().method());
    return r.abort();
  });
  await page.goto('/events?tab=cases');
  const note = page.getByLabel('跟进说明');
  const send = page.getByRole('button',{name:'提交复核'});
  const active = page.getByRole('group',{name:'办理记录列表'}).locator('[aria-pressed=true]');
  await note.fill('未提交的跟进记录');
  await expect(send).toBeEnabled();
  setResponse(503);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.getByText(/台账未能更新/)).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(note).toHaveValue('未提交的跟进记录');
  setResponse(200);
  items.reverse();
  await page.getByRole('button',{name:'刷新台账'}).click();
  await expect(active).toContainText('待办 1');
  await expect(send).toBeEnabled();
  await expect(note).toHaveValue('未提交的跟进记录');
  reference = 'source-2';
  await page.getByRole('button',{name:'刷新办理进度'}).click();
  await expect(page.getByLabel('结果依据')).toHaveValue('');
  await expect(send).toBeDisabled();
  await page.getByLabel('结果依据').selectOption(reference);
  await expect(send).toBeEnabled();
  expect(writes).toEqual([]);
});

test('调查审计按状态筛选、翻页和重试详情，仅展示选中任务的证据', async ({page})=>{
  const at = now.toISOString();
  const tasks = Array.from({length:11},(_,i)=>({
    id:'test-task-'+i, state:i===10?'partial':'complete', completed_tools:1, created_at:at, updated_at:at, failure:null,
  }));
  await stubOverview(page,'investigation-audit',200,{tasks});
  let unavailable = true;
  await page.route('**/api/bff/investigation-audit?id=*',r=>{
    const id = new URL(r.request().url()).searchParams.get('id');
    return unavailable ? r.fulfill({status:503,json:{}}) : r.fulfill({json:{detail:{
      id,objective:'current_installation',batchId:'batch-'+id,startedAt:at,updatedAt:at,identity:'lab-inspector',
      organization:'LabOrgMSP',state:'partial',failure:null,evidence:[{reference:'ev-1',tool:'inspect_quality',count:2,summary:'隔离样本',proofs:['sample-proof']}],
      calls:[],callHistoryKnown:true,suggestion:null,
    }}});
  });
  await page.goto('/investigation-audit');
  const list=page.locator('.investigation-list');
  await expect(list.locator('button')).toHaveCount(10);
  await page.getByRole('button',{name:'下一页'}).click();
  await expect(list.locator('button')).toHaveCount(1);
  await list.locator('button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('调查详情读取失败');
  unavailable = false;
  await dialog.getByRole('button',{name:'重新读取'}).click();
  await expect(dialog).toContainText('batch-test-task-10');
  await dialog.locator('summary').click();
  await expect(dialog.getByText('sample-proof')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('筛选调查状态').selectOption('partial');
  await expect(list.locator('button')).toHaveCount(1);
  await expect(list).toContainText('test-task-10');
});

function activationExample() {
  const policy = {...approvals.currentPolicy, releaseSeconds:600, maxRiskSeconds:300};
  return {currentPolicy:policy,candidates:[{
    id:'activation',state:'CANDIDATE',baseVersion:1,policy:{...policy,version:2},
    approvals:['PackOrgMSP','CellOrgMSP','LabOrgMSP','RecycleOrgMSP'].map(msp=>({msp})),
  }],previews:[]};
}

test('策略激活只接受本单核验，回读失败或列表落后不重复发送', async ({page}) => {
  const payload=activationExample();
  const setResponse = await stubOverview(page, 'policies', 200, payload);
  const posted: string[] = [];
  const reads: string[] = [];
  await page.route('**/api/bff/commands/policy-activations', r => {
    const body=r.request().postDataJSON();
    expect(body).toMatchObject({expectedActor:'pack-admin', data:{id:'activation'}});
    posted.push(body.requestId);
    return r.fulfill({json:{requestId:'other',stage:'ledger-verified',completed:true,txId:'foreign-tx'}});
  });
  await page.route('**/api/bff/transactions/*', r => {
    expect(r.request().method()).toBe('GET');
    reads.push(new URL(r.request().url()).pathname.split('/').at(-1)!);
    if (reads.length===1) return r.fulfill({status:404,json:{code:'NOT_FOUND'}});
    return r.fulfill({json:{requestId:posted[0],stage:'ledger-verified',completed:true,txId:'verified-tx'}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('/policies');
  const activate = page.getByRole('button',{name:'正式激活 (4/4)'});
  await activate.click();
  expect(posted).toHaveLength(0);
  await page.getByRole('button',{name:'再次点击确认正式激活'}).click();
  const alert = page.getByRole('alert').filter({hasText:'未收到确定回执'});
  await expect(alert).toBeVisible();
  expect(posted[0]).toBeTruthy();
  await expect(alert).toContainText(posted[0]);
  await expect(alert).not.toContainText(/foreign-tx|已上链确认/);
  await expect(activate).toBeDisabled();
  const check=page.getByRole('button',{name:'按单号核对回执'});
  await check.click();
  await expect(page.getByText(/尚未查到确定回执/)).toBeVisible();
  await expect(activate).toBeDisabled();
  setResponse(503);
  await check.click();
  await expect(page.getByText(/原交易已通过账本核验/)).toBeVisible();
  await expect(page.getByText(/上次成功加载的记录/)).toBeVisible();
  await expect(activate).toBeDisabled();
  setResponse(200);
  await page.getByRole('button',{name:'重试加载'}).click();
  await expect(page.getByText(/列表尚未同步/)).toBeVisible();
  await expect(activate).toBeDisabled();
  payload.currentPolicy.version=2;
  payload.candidates[0].state='ACTIVE';
  await page.getByRole('button',{name:'刷新策略状态'}).click();
  await expect(page.getByText('生效策略 v2',{exact:true})).toBeVisible();
  await expect(activate).toHaveCount(0);
  expect(posted).toHaveLength(1);
  expect(reads).toEqual([posted[0],posted[0]]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test('放行会签待核验时刷新不能解除锁定，明确无效后才允许再次操作', async ({page}) => {
  await page.clock.install({time:now});
  await page.clock.pauseAt(new Date(now.valueOf()+1000));
  await stubOverview(page,'releases',200,approvals);
  const commands:string[]=[];
  let checks=0;
  await page.route('**/api/bff/commands/release-approvals',r=>{
    const {requestId}=r.request().postDataJSON();
    commands.push(requestId);
    return r.fulfill({json:{requestId,stage:'submitted',completed:false}});
  });
  await page.route('**/api/bff/transactions/*',r=>{
    expect(r.request().method()).toBe('GET');
    expect(new URL(r.request().url()).pathname.split('/').at(-1)).toBe(commands[0]);
    checks++;
    return checks === 1 ? r.fulfill({status:503,json:{}}) :
      r.fulfill({json:{requestId:commands[0],stage:'invalid',completed:false,errorCode:'INVALID_LEDGER_TRANSACTION'}});
  });
  await page.goto('/approvals');
  const approve=page.getByRole('button',{name:/以 pack-approver 批准/});
  await approve.click();
  await expect(approve).toBeDisabled();
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  const check=page.getByRole('button',{name:'按单号核对回执'});
  await check.click();
  await expect(page.getByText(/尚未查到确定回执/)).toBeVisible();
  await expect(approve).toBeDisabled();
  await expect(page.getByRole('button',{name:'我已核对结果'})).toHaveCount(0);
  await check.click();
  await expect(page.getByText(/原交易已被拒绝或判定为无效/)).toBeVisible();
  await expect(approve).toBeEnabled();
  expect(checks).toBe(2);
  expect(commands).toHaveLength(1);
});

test('中断后原岗位可跨刷新和重新登录核对，其他企业不可见，同类写入不重发', async ({page}) => {
  await page.clock.setFixedTime(now);
  await stubOverview(page,'releases',200,approvals);
  const sent:string[] = [];
  const reads:string[] = [];
  await page.route('**/api/bff/commands/release-approvals', r=>{
    const {requestId} = r.request().postDataJSON();
    sent.push(requestId);
    return r.fulfill({json:{requestId,stage:'submitted',completed:false}});
  });
  await page.route('**/api/bff/transactions/*',r=>{
    expect(r.request().method()).toBe('GET');
    reads.push(new URL(r.request().url()).pathname.split('/').at(-1)!);
    if (reads.length===1) return r.fulfill({status:404,json:{code:'NOT_FOUND'}});
    return r.fulfill({json:{requestId:sent[0],stage:'ledger-verified',completed:true,txId:'fixture'}});
  });
  const relogin = async (actorName:string) => {
    const session='/api/bff/session';
    expect((await page.request.post(session,{data:{logout:true}})).ok()).toBeTruthy();
    expect((await page.request.post(session,{data:{actorName,intent:'login'}})).ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByRole('heading',{name:'审批任务',exact:true})).toBeVisible();
  };
  await page.goto('/approvals');
  const approve=page.getByRole('button',{name:/以 pack-approver 批准/});
  await approve.click();
  const check=page.getByRole('button',{name:'按单号核对回执'});
  await expect(check).toBeVisible();
  await page.reload();
  const original=page.getByRole('alert').filter({hasText:sent[0]});
  await expect(original).toBeVisible();
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage).includes('release-valid'))).toBe(false);
  await approve.click();
  await expect(page.getByText(/本次未发送/)).toBeVisible();
  await expect(original).toBeVisible();
  await relogin('cell-approver');
  await expect(page.locator('main')).not.toContainText(sent[0]);
  await expect(check).toHaveCount(0);
  await relogin('pack-approver');
  await expect(original).toBeVisible();
  expect(reads).toHaveLength(0);
  await check.click();
  await expect(original).toContainText('尚未查到确定回执');
  await expect(page.getByRole('button',{name:'我已核对结果'})).toHaveCount(0);
  await check.click();
  await expect(page.getByText('原交易已通过账本核验。',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'已核对业务记录'})).toBeVisible();
  await approve.click();
  await expect(page.getByText(/本次未发送/)).toBeVisible();
  await page.reload();
  await expect(approve).toBeVisible();
  await expect(check).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(reads).toEqual([sent[0],sent[0]]);
});

test('标签页存储不可用时仍可在原页只读核对',async ({page})=>{
  await page.clock.setFixedTime(now);
  await page.addInitScript(()=>Object.defineProperty(window,'sessionStorage',{
    get(){ throw new DOMException('disabled','SecurityError'); },
  }));
  await stubOverview(page,'releases',200,approvals);
  let posts=0;
  await page.route('**/api/bff/commands/release-approvals',r=>{posts++;return r.abort();});
  await page.route('**/api/bff/transactions/*',r=>r.fulfill({json:{
    requestId:new URL(r.request().url()).pathname.split('/').at(-1),
    stage:'invalid',completed:false,
  }}));
  await page.goto('/approvals');
  await page.getByRole('button',{name:/以 pack-approver 批准/}).click();
  await expect(page.getByText(/本标签页不能暂存/)).toBeVisible();
  await page.getByRole('button',{name:'按单号核对回执'}).click();
  await expect(page.getByText(/原交易已被拒绝或判定为无效/)).toBeVisible();
  expect(posts).toBe(1);
});

test('会签在响应前刷新仍保留原单，另一笔会签可以继续',async ({page})=>{
  await page.clock.setFixedTime(now);
  const releases = [approvals.releases[0],{...approvals.releases[0],id:'second-release',packId:'second-pack'}];
  await stubOverview(page,'releases',200,{...approvals,releases});
  const sent:string[]=[];
  let firstId='';
  let finish!:()=>void;
  const hold = new Promise<void>(resolve=>{finish=resolve;});
  await page.route('**/api/bff/commands/release-approvals',async route=>{
    const body=route.request().postDataJSON();
    sent.push(body.data.id);
    if (sent.length===1) {
      firstId=body.requestId;
      await hold;
      await route.abort().catch(()=>{});
    } else {
      await route.fulfill({status:403,json:{code:'FORBIDDEN'}});
    }
  });
  const submit = (row:string) => page.locator(`[data-row-key="${row}"]`).getByRole('button',{name:/以 pack-approver 批准/});
  await page.goto('/approvals');
  try {
    const started=page.waitForRequest('**/api/bff/commands/release-approvals');
    await submit('release-valid').click();
    await started;
    await page.reload();
  } finally { finish(); }
  const pending=page.getByRole('alert').filter({hasText:firstId});
  await expect(pending).toBeVisible();
  await submit('second-release').click();
  await expect(page.getByText('当前岗位无权执行该操作',{exact:true})).toBeVisible();
  await expect(pending).toBeVisible();
  await page.reload();
  await expect(pending).toBeVisible();
  await expect(page.getByRole('button',{name:'按单号核对回执'})).toHaveCount(1);
  expect(sent).toEqual(['release-valid','second-release']);
});

test('跳到审计页后才到达的成功回执，刷新后仍可找回', async ({page}) => {
  await stubOverview(page,'policies',200,activationExample());
  await page.route('**/api/bff/audit',r=>r.fulfill({json:audit}));
  let posts=0, reads=0, requestId='';
  let finish!:()=>void;
  const hold=new Promise<void>(resolve=>{finish=resolve;});
  const endpoint='**/api/bff/commands/policy-activations';
  await page.route(endpoint,async route=>{
    requestId=route.request().postDataJSON().requestId;
    posts++;
    await hold;
    await route.fulfill({json:{requestId,completed:true,stage:'ledger-verified',txId:'fixture'}});
  });
  await page.route('**/api/bff/transactions/*',route=>{
    reads++;
    expect(route.request().method()).toBe('GET');
    expect(new URL(route.request().url()).pathname.split('/').at(-1)).toBe(requestId);
    return route.fulfill({json:{requestId,completed:true,stage:'ledger-verified',txId:'fixture'}});
  });
  await page.goto('/policies');
  const check=page.getByRole('button',{name:'按单号核对回执'});
  try {
    await page.getByRole('button',{name:'正式激活 (4/4)'}).click();
    const started=page.waitForRequest(endpoint);
    await page.getByRole('button',{name:'再次点击确认正式激活'}).click();
    await started;
    await page.locator('a[href="/audit"]:visible').first().click();
    await expect(check).toBeVisible();
    const response=page.waitForResponse(endpoint);
    finish();
    await (await response).finished();
  } finally { finish(); }
  await page.reload();
  await expect(page.getByRole('alert').filter({hasText:requestId})).toBeVisible();
  expect(reads).toBe(0);
  await check.click();
  await expect(page.getByText('原交易已通过账本核验。',{exact:true})).toBeVisible();
  expect([posts,reads]).toEqual([1,1]);
});

test('重新核验期间不能把上一份分析附到已变化的审批快照', async ({page}) => {
  await page.clock.setFixedTime(now);
  await stubOverview(page,'releases',200,approvals);
  const endpoint = '**/api/bff/releases?review=*';
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => {release = resolve;});
  await page.route(endpoint,async route => {
    const snapshot = {checkedAt:now.toISOString(), samePolicy:true, qualityIssues:[], missingOrgs:[], components:[]};
    if (route.request().method()==='GET') {
      return route.fulfill({json:{...snapshot,sameSnapshot:++reads === 1}});
    }
    await held;
    return route.fulfill({json:{...snapshot,currentAnalysis:{measurements:[],missingRecords:['旧分析样本'],operationRules:[]}}});
  });
  await page.goto('/approvals');
  const card = page.locator('[data-row-key="release-valid"]');
  await card.getByRole('button',{name:'核对放行依据'}).click();
  const compare = page.getByRole('button',{name:'用当前数据重新分析'});
  try {
    const started = page.waitForRequest(r => r.method()==='POST' && r.url().includes('/releases?review='));
    await compare.click();
    await started;
    await page.getByRole('button',{name:'重新核验'}).click();
    await expect(page.getByText('已变化',{exact:true})).toBeVisible();
    const arrived = page.waitForResponse(endpoint);
    release();
    await (await arrived).finished();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  } finally { release(); }
  await expect(compare).toHaveCount(0);
  await expect(page.getByText(/当前重新分析/)).toHaveCount(0);
  expect(reads).toBe(2);
});
