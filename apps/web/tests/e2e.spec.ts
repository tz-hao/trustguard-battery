import { expect, test, type Page } from '@playwright/test';
import { checkExcludedRoutes } from './route-scope';
import { testAdminPassword } from './admin-password';

// This is a local read-only walkthrough of the seeded application. Only session
// changes are allowed. Mutating workflows have dedicated, isolated fixtures.
test.beforeEach(async ({page, baseURL}) => {
  const origin = new URL(baseURL!);
  expect(['127.0.0.1','localhost']).toContain(origin.hostname);
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin.origin) return route.abort();
    if (url.pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method()) &&
        !['/api/bff/session','/api/bff/management-session'].includes(url.pathname)) return route.abort();
    return route.continue();
  });
});

test.afterEach(async ({context,baseURL}) => {
  if (!['localhost','127.0.0.1'].includes(new URL(baseURL!).hostname)) return;
  await context.request.post('/api/bff/session', {data:{logout:true}});
});

const actors: string[][] = [
 ['cell-manufacturer','电芯建档员','/identity','/trace'],
 ['cell-approver','电芯审批员','/approvals'],
 ['pack-manufacturer','电池建档员','/identity','/trace'],
 ['pack-assembler','装配员','/trace','/identity'],
 ['pack-operator','生命周期管理员','/identity','/trace','/transfers'],
 ['pack-release','放行员','/approvals','/trace','/identity'],
 ['pack-approver','装配审批员','/approvals'],
 ['pack-custodian','交接员','/transfers','/trace','/identity'],
 ['lab-inspector','质量检测员','/inspections','/trace','/identity'],
 ['lab-auditor','独立复检员','/inspections','/trace','/identity'],
 ['lab-approver','质检审批员','/approvals'],
 ['recycle-custodian','回收交接员','/transfers','/identity','/trace'],
 ['recycle-recycler','回收处理员','/identity','/trace','/transfers'],
 ['recycle-approver','回收审批员','/approvals'],
 ...['cell','pack','lab','recycle'].map(org=>[org+'-admin','企业管理员','/enterprise','/pack-journey','/events','/risk','/audit','/policies','/organizations','/lab','/investigation-audit'])
];
const names: Record<string, string> = {cell:'电芯生产企业',pack:'PACK 装配企业',lab:'第三方检测机构',recycle:'回收处理企业'};

async function login(page: Page, actorName: string) {
  const [,label,landing] = actors.find(([name]) => name === actorName)!;
  const admin = actorName.endsWith('-admin');
  const password = admin ? testAdminPassword() : '';
  test.skip(admin && !password, '本地管理密码未配置');
  await page.goto('/login');
  const company = names[actorName.split('-')[0]];
  await page.locator('.org-list').getByRole('button', {name:new RegExp(company)}).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('.role').filter({hasText:label}).click();
  if (admin) {
    await dialog.getByLabel('管理员密码').fill(password!);
    await dialog.getByRole('button',{name:'进入企业工作台'}).click();
  }
  await expect(page.locator('main[data-route="'+landing+'"]')).toBeVisible();
  expect((await (await page.request.get('/api/bff/session')).json()).actor?.name).toBe(actorName);
}

async function checkLayout(page: Page, width: number) {
  await page.setViewportSize({width, height:width>800 ? 900 : 844});
  await expect.poll(() => page.locator('main').evaluate(el =>
    Math.max(document.documentElement.scrollWidth - innerWidth, el.scrollWidth - el.clientWidth),
  )).toBeLessThanOrEqual(1);
}

// Check real content on the seeded site. Page headings render before the reads finish.
const readyContent: Record<string,string> = {
  '/identity': '#id-summary',
  '/trace': '.trace-summary dl',
  '/approvals': '#approval-inbox',
  '/transfers': '.task-rows',
  '/inspections': '#inspection-ledger',
  '/enterprise': '.enterprise-stats',
  '/pack-journey': '.pack-journey',
  '/events': '.ev-filters',
  '/risk': '.risk-controls',
  '/audit': '.audit-book',
  '/policies': '.policy-overview',
  '/organizations': '.org-access summary',
  '/lab': '[aria-label="安全核验工作区"]',
  '/investigation-audit': 'h2',
};

// Validate action ownership on top of the real navigation and data checks.
// Only open read-only controls. Mutating paths run in the isolated workflow specs.
async function verifyRoleControls(page: Page, name: string, path: string, routes: string[]) {
  const main = page.locator('main[data-route="'+path+'"]');
  const hrefs = await main.locator('a[href^="/"]:visible:not([download])')
    .evaluateAll(links=>links.map(link=>new URL((link as HTMLAnchorElement).href).pathname));
  expect(hrefs.filter(href=>!routes.includes(href))).toEqual([]);
  await expect(main.getByText(/仅当前持有方|该事件要求|当前岗位无权查看|无权读取健康|需授权|需 .+ 身份提交/)).toHaveCount(0);
  if (path==='/identity') {
    const manufacturer = name==='cell-manufacturer' || name==='pack-manufacturer';
    const register = main.getByRole('button',{name:/新建批次|模组与电池包建档/});
    await expect(register).toHaveCount(manufacturer ? 1 : 0);
    if (manufacturer) {
      await register.click();
      const drawer = page.getByRole('dialog');
      const tiers = drawer.locator('#reg-kind option');
      await expect(tiers).toHaveCount(name==='cell-manufacturer' ? 1 : 2);
      expect(await tiers.evaluateAll(opts=>opts.map(o=>(o as HTMLOptionElement).value)))
        .toEqual(name==='cell-manufacturer' ? ['CELL'] : ['MODULE','PACK']);
      await expect(drawer.locator('#reg-batch-id')).toHaveCount(name==='cell-manufacturer'?1:0);
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
    }
    const examples:Record<string,string[]>={
      'cell-manufacturer':['production','supply'], 'pack-manufacturer':['pack-products'], 'pack-assembler':['assembly'],
    };
    const templates=examples[name] ?? [];
    const upload=main.locator('details').filter({has:page.locator('a[download]')});
    await expect(upload).toHaveCount(templates.length?1:0);
    if(templates.length){
      await upload.locator('summary').click();
      expect(await upload.locator('a[download]').evaluateAll(links=>links.map(l=>l.getAttribute('href'))))
        .toEqual(templates.map(file=>'/examples/mes-'+file+'.json'));
      await upload.locator('summary').click();
    }
    await expect(main.getByRole('button',{name:'导入健康快照'})).toHaveCount(name==='lab-inspector'?1:0);
    if(['pack-release','pack-assembler','recycle-recycler'].includes(name)){
      await expect(main.locator('#proof-sohPct, [aria-controls="proof-sohPct"], #proof-plannedScrapAt')).toHaveCount(0);
    }
    await expect(main.getByLabel('扫码时登记本站')).toHaveCount(['pack-release','lab-auditor'].includes(name)?0:1);
    if(!['pack-operator','recycle-recycler'].includes(name)){
      await expect(main.locator('#lifecycle-target-pack, #lifecycle-event-select')).toHaveCount(0);
    }
    const options=await main.locator('#lifecycle-event-select option').evaluateAll(os=>os.map(o=>(o as HTMLOptionElement).value));
    const valid=name==='pack-operator'?['installations','first-use','retirements']:['recycling-receipts','scrap-confirmations'];
    expect(options.every(o=>valid.includes(o))).toBe(true);
    await main.locator('#field-evidence-drawer > summary').click();
    await expect(main.locator('#field-evidence-drawer')).not.toContainText('无权读取');
    await main.locator('#field-evidence-drawer > summary').click();
  }
  if(path==='/trace'){
    await expect(main.getByRole('button',{name:'电芯供货授权'})).toHaveCount(name==='cell-manufacturer'?1:0);
    await expect(main.getByRole('button',{name:'装配清单'})).toHaveCount(name==='pack-assembler'?1:0);
    if(!['lab-inspector','lab-auditor'].includes(name)){
      await expect(main.getByRole('button',{name:'授权并调查此批次'})).toHaveCount(0);
    }
  }
  if(path==='/inspections'){
    const inspector=name==='lab-inspector';
    await expect(main.locator('#inspect-target')).toHaveCount(inspector?1:0);
    await expect(main.getByRole('button',{name:/签名 CSV 导入/})).toHaveCount(inspector?1:0);
    if(!inspector)await expect(main.getByRole('button',{name:/撤回|加密存储并签发/})).toHaveCount(0);
  }
  if(path==='/approvals' && name.endsWith('-approver')){
    await expect(main.locator('#release-pack')).toHaveCount(0);
    await expect(main.getByRole('button',{name:/提交申请|执行最终放行/})).toHaveCount(0);
  }
  if(path==='/transfers' && !name.endsWith('-custodian')){
    await expect(main.locator('#transfer-pack-select')).toHaveCount(0);
    await expect(main.getByRole('button',{name:/交接单发出|签收交接|取消交接|提交持有权/})).toHaveCount(0);
  }
  if(path==='/policies'){
    await expect(main.getByRole('button',{name:/审计员批准/})).toHaveCount(0);
    await expect(main.getByRole('button',{name:'推演合规策略'})).toBeVisible();
  }
  if(path==='/audit'){
    await expect(main.getByRole('button',{name:'用本机构审计证书签批'})).toHaveCount(0);
  }
}

for (const [name, , ...routes] of actors) {
  test(name+' 登录、岗位菜单、页面切换与刷新', async ({page}) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.name));
    page.on('console', entry => {
      if (entry.type() !== 'error') return;
      // Only record a high-level category and a known route, never page content or URLs.
      const path = new URL(page.url()).pathname;
      const message = entry.text();
      const kind = message.match(/net::ERR_[A-Z_]+|Minified React error #\d+|HTTP [45]\d{2}/)?.[0] ??
        (/hydration/i.test(message) ? 'hydration' : /Failed to (load|fetch)/i.test(message) ? 'resource' : 'other');
      const note = 'console.error ' + (routes.includes(path) ? path : 'navigation') + ' ' + kind;
      errors.push(note);
      test.info().annotations.push({type:'read-error', description:note});
    });
    page.on('response', response => {
      if (response.status() < 400) return;
      const path = new URL(response.url()).pathname;
      const group = /^\/api\/bff\/([a-z-]+)/.exec(path)?.[1] ?? 'page';
      const error = 'HTTP '+response.status()+' '+group;
      errors.push(error);
      test.info().annotations.push({type:'read-error',description:error});
    });
    await login(page,name);
    const side = page.locator('aside nav');
    const menu = await side.locator('a').evaluateAll(links=>links.map(link=>link.getAttribute('href')));
    const subviews: Record<string, string> = {'/risk':'/events', '/investigation-audit':'/audit'};
    expect(menu.sort()).toEqual(routes.filter(path=>!subviews[path]).sort());
    await checkExcludedRoutes(page,name,routes);
    for (const [index, path] of routes.entries()) {
      const parent = subviews[path];
      if (index) {
        if (!parent || !(await page.locator('main[data-route="'+parent+'"]').isVisible())) {
          await side.locator('a[href="'+(parent || path)+'"]').click();
        }
        if (parent) {
          const views=page.getByRole('group',{name:path==='/risk'?'异常视图':'取证来源'});
          await views.locator('a[href="'+path+'"]').click();
          await expect(views.locator('a[aria-current=page]')).toHaveAttribute('href',path);
        }
      }
      const main = page.locator('main[data-route="'+path+'"]');
      await expect(main.getByRole('heading').first()).toBeVisible();
      await expect(main.locator(readyContent[path]).first(), '等待读取 '+path).toBeVisible({timeout:15_000});
      if (path === '/identity') await expect(main.getByLabel('电池编码',{exact:true})).toHaveValue(/^[A-Z0-9]{24}(T[A-Z0-9]{1,6})?$/);
      await verifyRoleControls(page,name,path,routes);
      if (path === '/organizations') {
        await expect(main.locator('.org-access details')).toHaveJSProperty('open',false);
        await main.locator('.org-access summary').click();
        await expect(main.locator('.org-access details[open] code')).toHaveText(name);
        await expect(main.locator('.org-access details[open] li')).toHaveCount(routes.length);
      }
      if (path === '/lab') {
        const labs:Record<string,string[]> = {
          'cell-admin':['A6','A8'], 'pack-admin':['A1','A2','A4','A7'],
          'lab-admin':['A3'], 'recycle-admin':['A5'],
        };
        const projects = labs[name];
        const tabs = main.getByRole('group',{name:'选择核验项目'});
        await expect(tabs).toHaveCount(projects.length > 1 ? 1 : 0);
        expect(await main.locator('.lab-stage > article').evaluateAll(nodes=>nodes.map(n=>n.id)))
          .toEqual(projects.map(id=>'lab-'+id));
        for (const id of projects) {
          if (projects.length>1) await tabs.locator('button[aria-controls="lab-'+id+'"]').click();
          const active = main.locator('#lab-'+id);
          await expect(active).toBeVisible();
          await expect(active.locator('[aria-label="核验流程"]')).toBeVisible();
          await expect(active.locator('[aria-label="历史核验记录"]')).toBeVisible();
          await expect(main.locator('.lab-stage > article:visible')).toHaveCount(1);
        }
      }
      if (path === '/enterprise') await expect(main.locator('.enterprise-stats dd').first()).toHaveText(/^\d+$/);
      await expect(side.locator('a[aria-current=page]')).toHaveAttribute('href',parent || path);
      await expect(main.getByRole('alert')).toHaveCount(0);
      await checkLayout(page,1440);
      await checkLayout(page,390);
      await page.setViewportSize({width:1440,height:900});
    }
    await page.reload();
    const lastRoute=routes.at(-1)!;
    const reloaded=page.locator('main[data-route="'+lastRoute+'"]');
    await expect(reloaded).toBeVisible();
    await expect(reloaded.locator(readyContent[lastRoute]).first()).toBeVisible({timeout:15_000});
    await verifyRoleControls(page,name,lastRoute,routes);
    await expect(reloaded.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button',{name:'退出登录'}).click();
    await expect(page).toHaveURL(/\/login$/);
    expect((await (await page.request.get('/api/bff/session')).json()).authenticated).toBe(false);
    expect(errors).toEqual([]);
  });
}

for (const operation of ['custodian','operator'] as const) {
  test('电芯机构从在管电池包进入专项岗位，查档和切回主岗 · '+operation, async({page}) => {
    await login(page,'cell-manufacturer');
    const {packs}=await (await page.request.get('/api/bff/transfers')).json();
    const target=packs.find((a:{state:string})=>a.state==='IN_USE');
    test.skip(!target,'本地样本没有由电芯企业持有的在用电池包');
    const tasks=page.locator('details[aria-label="本企业专项办理"]');
    await tasks.locator('summary').click();
    const row=tasks.locator('li').filter({has:page.getByText(target.id,{exact:true})});
    const next=tasks.getByRole('button',{name:'下一页'});
    while (!await row.count() && await next.isVisible() && await next.isEnabled()) await next.click();
    await expect(row).toHaveCount(1);
    await checkLayout(page,390);
    await row.getByRole('button',{name:operation==='custodian' ? '办理交接' : /退役/}).click();
    const name='cell-'+operation;
    const picker=page.locator('.workspace-role-select');
    await expect(picker).toHaveValue(name);
    const custodian=operation==='custodian';
    const routes=custodian ? ['/transfers','/identity'] : ['/identity'];
    await expect(page.locator('main')).toHaveAttribute('data-route',routes[0]);
    await page.reload();
    await expect(picker).toHaveValue(name);
    const current=await (await page.request.get('/api/bff/session')).json();
    expect(current.actor.name===name && current.actor.taskAsset===target.id).toBe(true);
    await checkExcludedRoutes(page,name,routes);
    await page.setViewportSize({width:1440,height:900});
    const nav=page.locator('aside nav');
    expect((await nav.locator('a').evaluateAll(as=>as.map(a=>a.getAttribute('href')))).sort()).toEqual([...routes].sort());
    if (custodian) {
      const restricted=await (await page.request.get('/api/bff/transfers')).json();
      expect(restricted.packs.length===1 && restricted.packs[0].id===target.id).toBe(true);
      expect(restricted.transfers.every((t:{packId:string})=>t.packId===target.id)).toBe(true);
      await nav.locator('a[href="/identity"]').click();
    }
    await expect(page.locator('#id-summary h2')).toHaveText(target.id);
    await expect(page.locator('#id-ledger, .identity-examples, .identity-code-input')).toHaveCount(0);
    await expect(page.getByLabel('扫码时登记本站')).toHaveCount(0);
    await expect(tasks).toHaveCount(0);
    if (custodian) await expect(page.locator('#lifecycle-event-select')).toHaveCount(0);
    else await expect(page.locator('#lifecycle-event-select option')).toHaveText([/退役登记/]);
    await picker.selectOption('cell-manufacturer');
    await expect(page.locator('#id-ledger')).toBeVisible();
    await expect(tasks).toBeVisible();
    await expect(page.locator('#id-summary')).toBeVisible();
  });
}

test('从侧栏直接点击风险和调查入口，按下到松开期间目标不能移走', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'pack-admin');
  const side = page.locator('aside.workspace-rail');
  for (const [parent,path] of [['/events','/risk'],['/audit','/investigation-audit']]) {
    await side.locator('a[href="'+parent+'"]').click();
    await expect(side).toHaveCSS('width','224px');
    const entry = page.locator('main .work-views a[href="'+path+'"]');
    await entry.click({delay:210});
    await expect(page.locator('main')).toHaveAttribute('data-route',path);
    await expect(side.locator('a[aria-current="page"]')).toHaveAttribute('href',parent);
    await expect(side).toHaveCSS('width','76px');
  }
});

test('企业概况的待办可翻页，电池包与机构链接直达对应链上依据',async ({page})=>{
  await login(page,'pack-admin');
  const tasks=page.locator('.enterprise-tasks');
  const next=tasks.getByRole('button',{name:'下一页'});
  if(await next.isVisible()) {
    const before=await tasks.locator('.enterprise-row').first().getAttribute('href');
    await next.click();
    await expect(tasks.locator('.enterprise-row').first()).not.toHaveAttribute('href',before!);
    await tasks.getByRole('button',{name:'上一页'}).click();
    await expect(tasks.locator('.enterprise-row').first()).toHaveAttribute('href',before!);
  }
  const hero=page.locator('.current-pack');
  await expect(hero).toBeVisible();
  const code=await hero.locator('strong').innerText();
  const block=(await hero.locator('.own-step').innerText()).split('#').at(-1);
  expect(block).toMatch(/^[0-9]+$/);
  await hero.click();
  await expect(page.locator('.journey-id strong')).toHaveText(code);
  await expect(page.locator('.reader-value code')).toHaveText('区块 #'+block);
  await page.reload();
  await expect(page.locator('.reader-value code')).toHaveText('区块 #'+block);
  await page.locator('aside nav a[href="/enterprise"]').click();
  const party=page.locator('.enterprise-route a').first();
  const name=await party.innerText();
  await party.click();
  await expect(page.locator('.journey-id strong')).toHaveText(code);
  await expect(page.locator('.reader-value')).toContainText(name);
});

test('企业选择条固定，岗位切换不推移指针目标',async ({page})=>{
  await page.goto('/login');
  await page.locator('.org-list button').first().click();
  const dialog=page.getByRole('dialog');
  const companies=dialog.getByRole('group',{name:'选择所属企业'}).getByRole('button');
  await expect(companies).toHaveCount(4);
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:width>400?900:844});
    await expect(dialog.locator('.cards')).toBeVisible();
    // Compare settled controls, independently of the native dialog's entrance animation.
    await page.evaluate(()=>document.fonts.ready);
    await dialog.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
    await expect(dialog).toHaveCSS('transform','none');
    const at=()=>companies.first().evaluate(el=>el.getBoundingClientRect().top);
    const top=await at();
    for (const [index,count] of [2,6,3,3].entries()) {
      await companies.nth(index).click();
      await expect(companies.nth(index)).toHaveAttribute('aria-pressed','true');
      await expect(dialog.locator('[data-login-role]')).toHaveCount(count);
      await expect(dialog.locator('[data-login-role] b').first()).toHaveCSS('font-size','16px');
      expect(Math.abs(await at()-top)).toBeLessThanOrEqual(1);
    }
  }
  await dialog.locator('.admin-role').click();
  await expect(dialog.getByLabel('管理员密码')).toBeFocused();
  await dialog.getByRole('button',{name:'返回岗位'}).click();
  await expect(dialog.locator('.admin-role')).toBeFocused();
});

test('编码解析、建档抽屉和电芯供货授权入口', async ({page}) => {
  await login(page,'cell-manufacturer');
  await page.getByRole('button',{name:'非法编码反例'}).click();
  await expect(page.locator('.identity-code summary')).toContainText('编码解析拒绝');
  await page.getByRole('button',{name:/新建批次/}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('标准编码建档');
  await dialog.getByRole('button',{name:'关闭抽屉'}).click();
  await page.goto('/trace');
  await page.getByTitle('放大').click();
  await expect(page.getByText('115%',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'电芯供货授权'}).click();
  await expect(dialog.getByRole('heading',{name:'电芯供货授权'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('检测台账和量测录入入口，报告内容使用隔离响应', async ({page}) => {
  await login(page,'lab-inspector');
  const yieldList = page.locator('.inspection-yield');
  await expect(yieldList).toHaveJSProperty('open',false);
  await yieldList.locator('summary').click();
  const first=yieldList.locator('#inspection-batches [title]').first();
  await expect(first).toBeVisible();
  const next=yieldList.getByRole('button',{name:'下一页'});
  if(await next.isVisible()) {
    const id=await first.innerText();
    await next.click();
    await expect(first).not.toHaveText(id);
    const count = await yieldList.locator('#inspection-batches > div').count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(6);
  }
  await yieldList.locator('summary').click();
  await page.getByRole('button',{name:/签名 CSV 导入/}).click();
  await expect(page.getByLabel('选择待检测电芯（含批次）')).not.toHaveValue('');
  await page.getByRole('button',{name:'注入离群异常值'}).click();
  await expect(page.getByLabel('温度 (℃)')).toHaveValue('28.5');
  await page.getByRole('button',{name:'填充正常参考值'}).click();
  await expect(page.getByLabel('温度 (℃)')).toHaveValue('25');
  await page.route('**/api/bff/reports/*/content',r=>r.fulfill({status:403,json:{allowed:false}}));
  await page.getByRole('button',{name:'解密读取'}).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('访问被拦截');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('组织权限跳转与交易、日志、锚定批次核对', async ({page}) => {
  await login(page,'pack-admin');
  await page.goto('/organizations');
  const member = page.locator('.org-access details');
  await expect(member.locator('li')).toHaveCount(9);
  await expect(member.getByRole('heading',{name:'可访问模块'})).toHaveCount(0);
  await member.locator('summary').click();
  await expect(member.getByRole('heading',{name:'可访问模块'})).toBeVisible();
  await member.locator('a[href="/audit"]').click();
  await checkLayout(page,390);
  const firstRow = page.locator('.audit-transactions tbody tr').first();
  await expect(firstRow.locator('.audit-request')).toBeVisible();
  expect(await firstRow.evaluate(row=>{
    const request=row.querySelector('.audit-request')!.getBoundingClientRect();
    const verify=row.querySelector('[data-investigate]')!.getBoundingClientRect();
    return request.right<=verify.left || request.bottom<=verify.top;
  })).toBeTruthy();
  await firstRow.locator('[data-investigate]').click();
  await expect(page.getByRole('dialog').getByText('交易与关联证据')).toBeVisible();
  await checkLayout(page,390);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const tabs = page.getByRole('group',{name:'取证来源'});
  await tabs.getByRole('button',{name:/安全日志/}).click();
  await expect(page.getByText('操作者证书哈希')).toBeAttached();
  await expect(page).toHaveURL(/source=logs/);
  await page.reload();
  await expect(tabs.getByRole('button',{name:'安全日志'})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.audit-logs tbody tr').first()).toBeVisible();
  await tabs.getByRole('button',{name:/锚定批次/}).click();
  await expect(page.getByText('审计锚定批次',{exact:true})).toBeVisible();
  await page.locator('.audit-summary summary').click();
  await expect(page.getByText('安全日志上链锚定率')).toBeVisible();
  await tabs.getByRole('link',{name:'调查记录'}).click();
  await expect(page).toHaveURL(/\/investigation-audit$/);
  await tabs.getByRole('link',{name:'安全日志'}).click();
  await expect(page.locator('.audit-logs tbody tr').first()).toBeVisible();
});

test('历史电池包可由完整电池码查回，切换机构、证据和刷新后仍是同一电池', async ({page}) => {
  await login(page,'pack-operator');
  const {assets} = await (await page.request.get('/api/bff/assets')).json();
  const codes = assets.filter((a:{type:string})=>a.type==='PACK').map((a:{code:string})=>a.code) as string[];
  await page.getByRole('button',{name:'退出登录'}).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page,'pack-admin');
  await page.goto('/pack-journey');
  const switcher = page.getByLabel('切换电池包');
  const recent = await switcher.locator('option').allTextContents();
  const older = codes.filter(code=>!recent.includes(code));
  test.skip(!older.length,'本地样本没有超出最近列表的电池包');
  for (const code of older.slice(0,2)) {
    await page.getByLabel('完整电池码').fill(code.toLowerCase());
    await page.getByRole('button',{name:'按码查询'}).click();
    await expect(page.locator('.journey-id strong')).toHaveText(code);
    await expect(switcher.locator('option:checked')).toHaveText(code);
    const orgs = page.locator('.journey-orgs button');
    await orgs.first().click();
    await expect(orgs.first()).toHaveAttribute('aria-pressed','true');
    await page.locator('.journey-details summary').click();
    await expect(page.locator('.journey-details li').first()).toBeVisible();
    await page.reload();
    await expect(page.locator('.journey-id strong')).toHaveText(code);
  }
});

test('管理员异常分页、按编号检索、办理依据和风险凭证明细', async ({page}) => {
  await login(page,'pack-admin');
  await page.goto('/events');
  const list = page.getByRole('group',{name:'事件列表'});
  const next = page.getByRole('navigation',{name:'事件列表分页'}).getByRole('button',{name:'下一页'});
  await expect(list).toBeVisible();
  if (await next.isVisible()) {
    const before = await list.locator('button').first().getAttribute('data-row-key');
    await next.click();
    await expect(list.locator('button').first()).not.toHaveAttribute('data-row-key',before!);
  }
  await list.locator('button').last().click();
  const active = list.locator('[aria-pressed=true]');
  const id = await list.locator('button').last().getAttribute('data-row-key');
  await expect(active).toHaveAttribute('data-row-key',id!);
  await page.reload();
  await expect(active).toHaveAttribute('data-row-key',id!);
  await checkLayout(page,320);
  await expect(active).toHaveAttribute('data-row-key',id!);
  expect(await list.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1);
  await page.getByLabel('搜索记录').fill(id!);
  await expect(list).toHaveCount(0);
  await expect(page.getByRole('article',{name:'异常详情'})).toContainText('证据与时间线');
  await page.getByRole('button',{name:'异常办理台账'}).click();
  await expect(page.getByLabel('筛选办理进度')).toBeVisible();
  await page.goto('/risk');
  await expect(page.getByRole('article',{name:'异常详情'})).toContainText('记录原因');
  await expect(page.getByRole('region',{name:'跟进与复核'})).toBeVisible();
});
