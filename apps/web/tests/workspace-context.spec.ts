import {testAdminPassword} from './admin-password';
import {expect,test} from '@playwright/test';

test.beforeEach(({baseURL})=>{
  expect(['127.0.0.1','localhost']).toContain(new URL(baseURL!).hostname);
});

test('四企业业务目录及工作台落点',async({page,context})=>{
  test.setTimeout(120000);
  const directory=await (await context.request.get('/api/bff/session')).json();
  expect(directory.identities).toHaveLength(14);
  expect((await context.request.get('/api/bff/dashboard')).status()).toBe(401);
  for(const [company,role,count,path] of [
    ['电芯生产企业','电芯建档员',2,'/identity'],['PACK 装配企业','生命周期管理员',6,'/identity'],
    ['第三方检测机构','独立复检员',3,'/inspections'],['回收处理企业','回收交接员',3,'/transfers'],
  ] as const){
    await page.goto('/login');
    await page.getByRole('button',{name:/电芯生产企业/}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('button',{name:new RegExp(company)}).click();
    await expect(dialog.locator('[data-login-role]')).toHaveCount(count);
    await dialog.getByRole('button',{name:new RegExp(role)}).click();
    await expect(page).toHaveURL(new RegExp(path+'$'));
    await expect(page.getByLabel('切换服务端 mTLS 白名单身份').locator('option')).toHaveCount(count);
    await page.reload();
    await expect(page.getByLabel('切换服务端 mTLS 白名单身份')).toBeVisible();
    const home=await context.request.get('/',{maxRedirects:0});
    expect(home.status()).toBe(307);
    expect(new URL(home.headers().location,page.url()).pathname).toBe(path);
    for (const denied of ['/organizations','/risk','/api/bff/risk','/api/bff/audit','/api/bff/dashboard']) {
      expect((await context.request.get(denied)).status()).toBe(403);
    }
    await page.getByRole('button',{name:'退出登录'}).click();
    await expect(page).toHaveURL(/\/login$/);
  }
});

test('检测机构业务复检与管理员上下文独立',async({context,page})=>{
  const password=testAdminPassword();
  test.skip(!password,'本地管理密码未配置');
  const api=context.request;
  await api.post('/api/bff/session',{data:{actorName:'lab-auditor'}});
  expect((await api.get('/api/bff/inspections')).status()).toBe(200);
  expect((await api.get('/api/bff/investigation-audit')).status()).toBe(403);
  expect((await api.get('/policies')).status()).toBe(403);
  expect((await api.post('/api/bff/management-session',{data:{actorName:'lab-auditor'}})).status()).toBe(403);
  await api.post('/api/bff/session',{data:{logout:true}});
  await page.goto('/manage/login');
  await page.locator('.org-list').getByRole('button',{name:/第三方检测机构/}).click();
  await page.getByRole('button',{name:/企业管理员/}).click();
  await page.getByLabel('管理员密码').fill(password);
  await page.getByRole('button',{name:'进入企业工作台'}).click();
  await expect(page).toHaveURL(/\/enterprise$/);
  expect((await (await api.get('/api/bff/session')).json()).actor.name).toBe('lab-admin');
  expect((await api.get('/api/bff/dashboard')).status()).toBe(403);
  await page.goto('/organizations');
  await expect(page.getByRole('heading',{name:'联盟机构与岗位'})).toBeVisible();
  await page.getByRole('button',{name:/PACK 装配企业/}).click();
  await expect(page.locator('#roles-PackOrgMSP')).toBeVisible();
  expect((await (await api.get('/api/bff/session')).json()).actor.name).toBe('lab-admin');
  await page.goto('/risk');
  await expect(page.getByRole('heading',{name:'风险触发原因'})).toBeVisible();
  await page.getByRole('link',{name:'安全策略管理'}).click();
  await expect(page).toHaveURL(/\/policies$/);
  expect((await api.get('/api/bff/policies')).status()).toBe(200);
  expect((await api.get('/api/bff/inspections')).status()).toBe(403);
  expect((await api.get('/api/bff/releases')).status()).toBe(403);
  const audit=await api.get('/api/bff/investigation-audit');
  expect(audit.status()).toBe(200);
  for(const t of (await audit.json()).tasks)expect(Object.keys(t).sort()).toEqual(['id','created_at','updated_at','completed_tools','failure','state'].sort());
  await page.goto('/investigation-audit');
  await expect(page.getByRole('heading',{name:'本机构调查审计'})).toBeVisible();
  await api.post('/api/bff/session',{data:{logout:true}});
});

for(const [company,admin,scenarios] of [
  ['电芯生产企业','cell-admin',['A6','A8']],
  ['PACK 装配企业','pack-admin',['A1','A2','A4','A7']],
  ['第三方检测机构','lab-admin',['A3']],
  ['回收处理企业','recycle-admin',['A5']],
] as const){
  test(company+'管理员从日常岗位登录且只显示本机构实验',async({page,context})=>{
    const password=testAdminPassword();
    test.skip(!password,'本地管理密码未配置');
    await page.goto('/login');
    await page.locator('.org-list').getByRole('button',{name:new RegExp(company)}).click();
    const dialog=page.getByRole('dialog');
    await expect(dialog.getByRole('button',{name:'系统管理'})).toHaveCount(0);
    await dialog.getByRole('button',{name:/企业管理员/}).click();
    await dialog.getByLabel('管理员密码').fill(password);
    await dialog.getByRole('button',{name:'进入企业工作台'}).click();
    await expect(page).toHaveURL(/\/enterprise$/);
    const session=await (await context.request.get('/api/bff/session')).json();
    expect(session.actor).toMatchObject({name:admin,workspace:'management'});
    expect(session.identities.map((i:{name:string})=>i.name)).toEqual([admin]);
    await page.goto('/manage');
    await expect(page).toHaveURL(/\/enterprise$/);
    await page.emulateMedia({reducedMotion:'reduce'});
    let calls=0;
    // The real lab endpoint is deliberately unreachable during replay and receipt rendering tests.
    await page.route('**/api/bff/lab/run', route=>{
      calls++;
      if (calls===1) return route.fulfill({json:{results:[{
        id:'A4', actorUsed:{name:'mock-custodian'}, responseSummary:{rawBody:[]},
        checkPassed:true, stateUnchanged:false, beforeDigest:'00'.repeat(32), afterDigest:'00'.repeat(31)+'ff',
      }]}});
      return route.fulfill({json:{results:[]}});
    });
    await page.goto('/lab');
    await expect(page.locator('.lab-topic code')).toHaveText([...scenarios]);
    await expect(page.locator('.lab-options button')).toHaveCount(scenarios.length > 1 ? scenarios.length : 0);
    const labAction = page.locator('.lab-stage article:visible .lab-actions .mg-button');
    await expect(labAction).toHaveCSS('background-color','rgb(237, 244, 250)');
    await expect(labAction).toHaveCSS('height','40px');
    for (const id of scenarios) {
      if (scenarios.length > 1) await page.locator('.lab-options button').filter({hasText:id}).click();
      await expect(page.locator('.lab-stage article:visible')).toHaveAttribute('id', 'lab-'+id);
      await expect(page.getByRole('group',{name:'核验流程'})).toBeVisible();
      const section=page.locator('#lab-'+id);
      const archive=section.locator('.lab-archive > .lab-receipt');
      const recorded=(await archive.count())>0;
      const replay=section.getByRole('button',{name: recorded ? '回放历史回执' : '查看核验流程'});
      await expect(replay).toHaveCSS('height','40px');
      if (!recorded) await expect(section.locator('.lab-verdict')).toHaveText('暂无核验结果');
      await replay.click();
      await expect(section.locator('.lab-archive > .lab-receipt[open]')).toHaveCount(recorded ? 1 : 0);
      await expect(page.locator('#lab-'+id+' .lab-bench')).toHaveAttribute('data-phase','history');
    }
    expect(calls).toBe(0);
    if(admin==='pack-admin'){
      await page.locator('.lab-options button').last().press('ArrowLeft');
      const current=page.locator('#lab-A4');
      await expect(current).toBeVisible();
      const run=current.getByRole('button',{name:/开始安全核验/});
      if(await run.count()){
        await run.click();
        await expect(current.locator('.lab-decision')).toContainText('摘要有变化');
        await expect(current.locator('.lab-comparison')).toContainText('31 / 32 字节一致');
        await expect(current.locator('.lab-bars i[data-changed=true]')).toHaveCount(1);
        await expect(current.locator('.lab-bench')).toHaveAttribute('data-phase','failed');
        await current.getByRole('button',{name:/重新核验/}).click();
        await expect(current.getByRole('alert')).toContainText('无法判定');
        await expect(current.locator('.lab-bench')).toHaveAttribute('data-phase','unknown');
        await expect(current.locator('.lab-comparison')).toHaveCount(0);
        expect(calls).toBe(2);
      }
    }
    await context.request.post('/api/bff/session',{data:{logout:true}});
  });
}
