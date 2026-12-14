import { checkExcludedRoutes } from './route-scope.ts';
import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { startTransferWeb } from '../../../tests/fixtures/transfer_web.mjs';

test('独立复核按企业验密，管理和业务身份均不能直接切入', async ({ page }) => {
  test.setTimeout(90_000);
  const unique = randomBytes(32).toString('hex');
  const shared = randomBytes(32).toString('hex');
  const site = await startTransferWeb({ reviewerPasswords: { lab: unique, cell: shared, recycle: shared } });
  const api = page.request;
  const login = (prefix, org, password) => api.post(site.url + '/api/bff/management-session', {
    data: { intent: 'login', actorName: prefix + '-auditor', organization: org, password },
  });
  const logout = () => api.post(site.url + '/api/bff/session', { data: { logout: true } });
  try {
    for (const [prefix, org] of [['cell', 'CellOrgMSP'], ['recycle', 'RecycleOrgMSP'], ['pack', 'PackOrgMSP']]) {
      expect((await login(prefix, org, shared)).status()).toBe(403);
    }
    expect((await login('lab', 'PackOrgMSP', unique)).status()).toBe(403);
    expect((await login('lab', 'LabOrgMSP', shared)).status()).toBe(401);
    await site.loginAdmin(api);
    expect((await login('lab', 'LabOrgMSP', unique)).status()).toBe(403);
    await logout();
    await api.post(site.url + '/api/bff/session', { data: { actorName: 'lab-auditor' } });
    expect((await api.get(site.url + '/api/bff/policies')).status()).toBe(403);
    expect((await login('lab', 'LabOrgMSP', unique)).status()).toBe(403);
    await logout();

    // Only policy presentation is stubbed. The Next login, session and route guards run normally.
    await page.route('**/api/bff/policies', route => route.fulfill({ json: {
      currentPolicy: { version: 2, requiredOrgs: [], highRiskOrgs: [], maxRiskSeconds: 300, releaseSeconds: 600 },
      candidates: [{ id: 'review', state: 'CANDIDATE', baseVersion: 2, policy: { version: 3 }, approvals: [{ msp: 'LabOrgMSP' }] }],
      previews: [],
    } }));
    await page.goto(site.url + '/login');
    const dialog = page.getByRole('dialog');
    await page.locator('.org-list').getByRole('button', { name: /电芯生产企业/ }).click();
    await dialog.getByRole('button', { name: /企业管理员/ }).click();
    await expect(dialog.getByRole('button', { name: '独立复核登录' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.locator('.org-list').getByRole('button', { name: /第三方检测机构/ }).click();
    await dialog.getByRole('button', { name: /企业管理员/ }).click();
    await dialog.getByRole('button', { name: '独立复核登录' }).click();
    await dialog.getByLabel('本企业复核密码').fill(unique);
    await dialog.getByRole('button', { name: '进入独立复核' }).click();
    await expect(page).toHaveURL(site.url + '/policies');
    await page.reload();
    await expect(page.getByText('本组织已批准', {exact:true})).toBeVisible();
    await expect(page.getByRole('button', { name: /本组织已批准|审计员批准|正式激活/ })).toHaveCount(0);
    const session = await (await api.get(site.url + '/api/bff/session')).json();
    expect(session.actor).toMatchObject({ workspace: 'management', name: 'lab-auditor', mspId: 'LabOrgMSP' });
    expect(session.identities.map(i => i.name)).toEqual(['lab-auditor']);
    expect((await api.get(site.url + '/audit')).status()).toBe(200);
    expect((await api.get(site.url + '/lab')).status()).toBe(403);
    await logout();
    expect((await api.get(site.url + '/api/bff/policies')).status()).toBe(401);
  } finally { await site.close(); }
});

test('四家企业独立复核只展示本机构可签事项，签署、刷新和只读调查衔接',async ({page})=>{
  test.setTimeout(130_000);
  const orgs=[
    ['cell','CellOrgMSP','电芯生产企业'],['pack','PackOrgMSP','PACK 装配企业'],
    ['lab','LabOrgMSP','第三方检测机构'],['recycle','RecycleOrgMSP','回收处理企业'],
  ];
  const reviewerPasswords=Object.fromEntries(orgs.map(([prefix])=>[prefix,randomBytes(32).toString('hex')]));
  const site=await startTransferWeb({reviewerPasswords});
  const approved=[];
  let current='',signed=false;
  const submitted=[];
  const policy={version:1,requiredOrgs:orgs.slice(0,3).map(row=>row[1]), highRiskOrgs:orgs.map(row=>row[1]),
    releaseSeconds:600,maxRiskSeconds:600,simulationOnly:true};
  // Real session login and navigation with isolated, temporary certificates.
  // Only the reads and signing responses below are simulated.
  await page.route('**/api/bff/policies', r=>r.fulfill({json:{
    currentPolicy:policy, previews:[],
    candidates:[{id:'fixture-policy',state:'CANDIDATE',policy:{...policy,version:2},baseVersion:1,approvals:approved}],
  }}));
  await page.route('**/api/bff/investigation-audit*',r=>r.fulfill({json:{tasks:[]}}));
  await page.route('**/api/bff/audit*', r=>{
    const record={assetId:'fixture-pack',assetCode:null,id:'own-change',field:'firstUseAt',oldValue:'2025-01-01',
      newValue:'2025-01-02',reason:'复核样本',evidenceRef:'test-1',proposerMSP:'PackOrgMSP', proposerRole:'operator',
      requiredOrgs:[current],approvals:signed?[{msp:current,at:'2026-01-01T00:00:00Z'}]:[],status:signed?'signed':'awaiting',
      expiresAt:new Date(Date.now()+600000).toISOString(),receipts:[]};
    return r.fulfill({json:{transactions:[],securityLogs:[],auditBatches:[],auditorRoleActive:true,ledgerAudits:[],
      corrections:[record,{...record,id:'expired',assetId:'expired-pack',status:'awaiting',approvals:[],expiresAt:'2020-01-01T00:00:00Z'},
        {...record,id:'other',assetId:'other-pack',requiredOrgs:orgs.map(row=>row[1]).filter(org=>org!==current)}]}});
  });
  await page.route('**/api/bff/commands/*',r=>{
    const operation=r.request().url().split('/').pop();
    const body=r.request().postDataJSON();
    const expected=orgs.find(row=>row[1]===current)[0]+'-auditor';
    if(body.expectedActor!==expected) return r.abort();
    if(operation==='policy-approvals' && body.data.id==='fixture-policy' && !approved.some(row=>row.msp===current)){
      approved.push({msp:current});
    }else if(operation==='lifecycle-correction-approvals' && body.data.id==='own-change' && !signed){
      signed=true;
    }else return r.abort();
    submitted.push([current,operation]);
    return r.fulfill({json:{requestId:body.requestId,completed:true,stage:'ledger-verified',txId:'test-'+operation}});
  });
  try{
    for(const [prefix,org,company] of orgs){
      current=org;
      signed=false;
      await page.goto(site.url+'/login');
      const dialog=page.getByRole('dialog');
      await page.locator('.org-list').getByRole('button',{name:new RegExp(company)}).click();
      await dialog.getByRole('button',{name:/企业管理员/}).click();
      await dialog.getByRole('button',{name:'独立复核登录'}).click();
      await dialog.getByLabel('本企业复核密码').fill(reviewerPasswords[prefix]);
      await dialog.getByRole('button',{name:'进入独立复核'}).click();
      await expect(page.locator('main')).toHaveAttribute('data-route','/policies');
      const actor=(await (await page.request.get(site.url+'/api/bff/session')).json()).actor;
      expect([actor.name,actor.workspace,actor.mspId]).toEqual([prefix+'-auditor','management',org]);
      await checkExcludedRoutes(page,actor.name,['/audit','/policies','/investigation-audit']);
      const nav=page.locator('aside nav');
      expect((await nav.locator('a').evaluateAll(as=>as.map(a=>a.getAttribute('href')))).sort()).toEqual(['/audit','/policies']);
      await expect(page.getByRole('button',{name:/推演合规策略|正式激活/})).toHaveCount(0);
      await page.getByRole('button',{name:/审计员批准/}).click();
      await expect(page.getByText('本组织已批准',{exact:true})).toBeVisible();
      await page.reload();
      await expect(page.getByText('本组织已批准',{exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:/审计员批准|正式激活/})).toHaveCount(0);
      await nav.locator('a[href="/audit"]').click();
      const inbox=page.getByRole('region',{name:'生命周期日期更正待办'});
      await expect(inbox.locator(':scope > details')).toHaveCount(1);
      await inbox.getByText(/fixture-pack ·/).click();
      await inbox.getByRole('button',{name:'用本机构审计证书签批'}).click();
      await expect(inbox).toContainText('签批已由账本核验');
      await page.reload();
      await expect(inbox).toContainText('本机构待签批 0 项');
      await inbox.locator('input[type=checkbox]').check();
      await expect(inbox).not.toContainText('other-pack');
      await expect(inbox).toContainText('已到期');
      await expect(inbox.locator('button')).toHaveCount(0);
      await page.getByRole('link',{name:'调查记录'}).click();
      await expect(page.locator('main')).toHaveAttribute('data-route','/investigation-audit');
      await expect(page.getByText('本机构暂无批次调查记录')).toBeVisible();
      await page.getByRole('button',{name:'退出登录'}).click();
      await expect(page).toHaveURL(site.url+'/login');
    }
    expect(submitted).toEqual(orgs.flatMap(([,org])=>[[org,'policy-approvals'],[org,'lifecycle-correction-approvals']]));
  }finally{await site.close();}
});
