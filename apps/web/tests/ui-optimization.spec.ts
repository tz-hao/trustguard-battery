import { expect, test, type Page } from '@playwright/test';

// The route proxy uses the server session before browser interception. Only business
// data is simulated. No command request may go to the real API during these checks.
test.beforeEach(({baseURL}) => {
  expect(['127.0.0.1', 'localhost']).toContain(new URL(baseURL!).hostname);
});

test.afterEach(async ({context}) => {
  await context.request.post('/api/bff/session', {data: {logout: true}});
});

async function setBusinessSession(page: Page, actorName: string) {
  const response = await page.request.post('/api/bff/session', {data: {actorName}});
  expect(response.ok()).toBeTruthy();
  expect((await response.json()).actor?.name).toBe(actorName);
}

const PACK_ONE = {
  id: 'pack-alpha',
  code: 'DMAPE010000001E110000101',
  type: 'PACK',
  makerCode: 'DMA',
  makerMSP: 'PackOrgMSP',
  chemistry: 'TERNARY',
  model: 'sim-3000',
  holderMSP: 'PackOrgMSP',
  simulation: true,
  manufacturedAt: '2024-01-01',
  designLifeMonths: 96,
  state: 'IN_USE',
  statusLabel: '使用中',
  quality: 'QC_PASSED',
  version: 5,
  assemblyVersion: 1,
  children: ['mod-1'],
  inspectionVersion: 1,
  installedAt: '2024-02-01T00:00:00Z',
  firstUseAt: '2024-03-01T00:00:00Z',
  serviceAge: { years: 2, months: 8, days: 18 },
  retiredAt: null,
  recyclingReceivedAt: null,
  scrappedAt: null,
  scrapped: false,
  updatedAt: '2026-11-18T00:00:00Z',
  txId: 'a'.repeat(64),
  evidence: { txId: 'a'.repeat(64), updatedAt: '2026-11-18T00:00:00Z', simulation: true, source: 'FABRIC_COMMITTED_STATE' },
};

const PACK_TWO = {
  ...PACK_ONE,
  id: 'pack-beta',
  code: 'DMAPB010000001E110000202',
  chemistry: 'LFP',
  state: 'RELEASED',
  statusLabel: '已放行',
  version: 3,
  installedAt: null,
  firstUseAt: null,
  serviceAge: null,
};

const CELL_BOUND = {
  ...PACK_ONE,
  id: 'cell-bound',
  code: 'SMACB010000001E110000303',
  type: 'CELL',
  makerCode: 'SMA',
  makerMSP: 'CellOrgMSP',
  holderMSP: 'CellOrgMSP',
  state: 'ASSEMBLED',
  statusLabel: '已装配',
  parentId: 'mod-1',
  children: [],
};

const MODULE_BOUND = {
  ...PACK_ONE,
  id: 'mod-1',
  code: 'DMAMB010000001E110000404',
  type: 'MODULE',
  state: 'ASSEMBLED',
  statusLabel: '已装配',
  children: ['cell-bound'],
};

async function installMockBackend(page: Page, actorName?: string) {
  if (actorName) await setBusinessSession(page, actorName);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.route('**/api/bff/**', async route => {
    const req = route.request();
    const u = new URL(req.url());
    const segments = u.pathname.split('/').filter(Boolean);
    const tail = segments[segments.length - 1];

    if (tail === 'session') return route.continue();

    if (tail === 'dashboard') {
      return route.fulfill({
        json: {
          summary: {
            totalAssets: 4,
            cells: 1,
            modules: 1,
            packs: 2,
            passedAssets: 4,
            rejectedAssets: 0,
            reviewRequiredAssets: 0,
            notTestedAssets: 0,
            pendingReleases: 1,
            pendingTransfers: 1,
            activePolicyVersion: 2,
            ledgerHeight: '720',
            indexedBlock: '720',
            stale: false,
            indexedUpdatedAt: '2026-11-18T00:00:00Z',
            chaincode: { name: 'battery', version: '1.5', sequence: '6' },
            riskReady: true,
            auditLogsTotal: 12,
            auditAnchoredTotal: 12,
            auditPendingTotal: 0,
            auditBatchesTotal: 2,
            rejectedTxCount: 3,
          },
          recentAssets: [PACK_ONE, PACK_TWO, MODULE_BOUND, CELL_BOUND],
          batches: [{ id: 'batch-1', makerMSP: 'CellOrgMSP', materialLotIds: ['lot-1'], simulation: true, cellCount: 1, passedCount: 1, rejectedCount: 0, reviewRequiredCount: 0, notTestedCount: 0 }],
          pendingReleases: [],
          pendingTransfers: [],
          recentRejections: [],
          recentAlerts: [],
          organizations: [
            { mspId: 'CellOrgMSP', label: '电芯制造企业', gatewayEndpoint: 'localhost:17051', roles: [{ name: 'cell-manufacturer', role: 'manufacturer' }] },
            { mspId: 'PackOrgMSP', label: 'PACK 装配企业', gatewayEndpoint: 'localhost:19051', roles: [{ name: 'pack-assembler', role: 'assembler' }] },
            { mspId: 'LabOrgMSP', label: '第三方检测机构', gatewayEndpoint: 'localhost:21051', roles: [{ name: 'lab-inspector', role: 'inspector' }] },
            { mspId: 'RecycleOrgMSP', label: '退役回收企业', gatewayEndpoint: 'localhost:23051', roles: [{ name: 'recycle-recycler', role: 'recycler' }] },
          ],
          simulationData: true,
        },
      });
    }

    if (tail === 'assets') {
      return route.fulfill({ json: { assets: [PACK_ONE, PACK_TWO, MODULE_BOUND, CELL_BOUND] } });
    }

    if (tail === 'batches') {
      return route.fulfill({ json: { batches: [{ id: 'batch-1', cellCount: 1, cells: [CELL_BOUND] }] } });
    }

    if (tail === 'battery') {
      const code = u.searchParams.get('code') ?? PACK_ONE.code;
      const found = [PACK_ONE, PACK_TWO, MODULE_BOUND, CELL_BOUND].find(a => a.code === code) ?? PACK_ONE;
      return route.fulfill({
        json: {
          codeValid: true,
          rawCode: found.code,
          registered: true,
          battery: found,
          health: { allowed: true, data: { sohPct: 96.5, cycleCount: 142, measuredAt: '2026-11-18T00:00:00Z', sourceHash: 'b'.repeat(64) } },
          history: [{ txId: found.txId, at: found.updatedAt, value: found }],
          inspections: [],
          edges: [],
          corrections: [],
        },
      });
    }

    if (tail === 'transfers') {
      return route.fulfill({ json: { transfers: [], packs: [PACK_ONE, PACK_TWO] } });
    }

    if (tail === 'trace') {
      return route.fulfill({
        json: {
          mode: 'batch',
          batchMeta: { id: 'batch-1', makerMSP: 'CellOrgMSP', materialLotIds: ['lot-1'], cells: [CELL_BOUND] },
          modules: [MODULE_BOUND],
          trace: {
            batchId: 'batch-1',
            current: { packIds: ['pack-alpha'] },
            historical: { packIds: ['pack-alpha'], paths: [{ cellId: 'cell-bound', moduleId: 'mod-1', packId: 'pack-alpha', historical: false }] },
            packs: [PACK_ONE],
            indexedBlock: '720',
            ledgerHeight: '720',
            stale: false,
            updatedAt: '2026-11-18T00:00:00Z',
          },
        },
      });
    }

    if (tail === 'assembly-authorizations') {
      return route.fulfill({
        json: { completed: false, stage: 'rejected', errorCode: 'INVALID_SUPPLY', requestId: 'req-supply-1' },
      });
    }

    if (tail === 'assembly') {
      return route.fulfill({
        json: { completed: false, stage: 'rejected', errorCode: 'INVALID_ASSEMBLY', requestId: 'req-asm-1' },
      });
    }

    if (tail === 'audit') {
      return route.fulfill({ json: { transactions: [], securityLogs: [], auditBatches: [], auditorRoleActive: false, ledgerAudits: [] } });
    }

    if (tail === 'ai') {
      return route.fulfill({ json: u.searchParams.has('assetId') ? { latest: null } : { available: false, reason: 'AI_DISABLED' } });
    }

    if (tail === 'scans') {
      return route.fulfill({ json: [] });
    }

    return route.fulfill({ json: {} });
  });

  return errors;
}

test('企业登录只展示本机构业务岗位和管理员，登录后限定业务菜单', async ({ page }) => {
  const errors = await installMockBackend(page);
  await page.goto('/login');
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await page.locator('.org-list').getByRole('button', { name: /电芯生产企业/ }).click();
  const roles = page.getByRole('dialog');
  await expect(roles.locator('[data-login-role]')).toHaveCount(2);
  await expect(roles.getByRole('button', { name: /企业管理员/ })).toBeVisible();
  await expect(roles.getByRole('button', { name: /只读观察员/ })).toHaveCount(0);
  await roles.getByRole('button', { name: /电芯建档员/ }).click();
  await expect(page).toHaveURL(/\/identity/);
  const nav = page.getByRole('navigation', { name: '主导航' });
  await expect(nav.getByRole('link', { name: '电池数字身份' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '电池谱系追溯' })).toBeVisible();
  await expect(nav.getByRole('link', { name: '企业交接管理' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: '联合审批中心' })).toHaveCount(0);

  const rail = page.locator('.workspace-rail');
  await rail.hover();
  await expect(rail).toHaveCSS('width', '224px');
  await page.locator('main').hover();
  await expect(rail).toHaveCSS('width', '76px');
  await expect(rail.getByRole('button', { name: /[展收][开起]侧边栏/ })).toHaveCount(0);

  await expect(page.getByRole('button', { name: '临时切换至全局演示视图' })).toHaveCount(0);
  await expect(page.getByLabel('切换服务端 mTLS 白名单身份').locator('option[value="pack-assembler"]')).toHaveCount(0);
  expect((await page.request.get('/transfers')).status()).toBe(403);
  expect(errors).toEqual([]);
});

test('优化 1 + Bug 1：生命周期事件电池切换下拉框 & 24位码建档角色预检与日期自动同步', async ({ page }) => {
  const errors = await installMockBackend(page, 'pack-operator');
  await page.goto('/identity?code=' + PACK_ONE.code);

  // Optimization 1: Switch battery right inside Lifecycle Event card
  const packSelect = page.getByLabel('选择推进生命周期的电池');
  await expect(packSelect).toHaveValue('pack-alpha');
  await packSelect.selectOption('pack-beta');
  await expect(page.getByText('pack-beta').first()).toBeVisible();

  await page.request.post('/api/bff/session', {data: {logout: true}});
  await setBusinessSession(page, 'cell-manufacturer');
  await page.reload();
  await page.getByRole('button', { name: /新建批次 \/ 24 位码建档/ }).click();
  const kinds = page.getByLabel('层级类型（按组织授权）');
  await expect(kinds.locator('option')).toHaveCount(1);
  await expect(kinds).toHaveValue('CELL');

  // Changing manufacturedAt auto-updates X15-X17 in 24-char code (2025-05-12 => F5C)
  await page.getByLabel('制造日期', {exact: true}).fill('2025-05-12');
  await expect(page.getByLabel('24 位标准编码（X15–X17 自动与制造日期同步）')).toHaveValue(/^SMACB010000001F5C\d{7}$/);

  await page.getByRole('button', { name: '关闭抽屉' }).click();
  expect(errors).toEqual([]);
});

test('优化 2：企业交接单发出凭证 SHA-256 系统自动生成与实时有效性校验', async ({ page }) => {
  const errors = await installMockBackend(page, 'pack-custodian');
  await page.goto('/transfers');
  await page.locator('.task-compose > summary').click();

  const input = page.getByLabel('发出凭证 SHA-256');
  const submit = page.getByRole('button', { name: '创建交接单' });
  await expect(submit).toBeDisabled();

  await input.fill('not-a-valid-hex');
  await expect(page.getByText(/格式无效：仅允许十六进制字符/)).toBeVisible();
  await expect(submit).toBeDisabled();

  await page.getByRole('button', { name: '系统自动生成' }).click();
  await expect(input).toHaveValue(/^[0-9a-f]{64}$/);
  await expect(submit).toBeEnabled();
  const filter = page.getByLabel('查找交接电池包');
  const pack = page.locator('#transfer-pack-select');
  const original = await input.inputValue();
  await filter.fill(PACK_TWO.id);
  await expect(pack).toHaveValue('');
  await expect(input).toBeDisabled();
  await expect(submit).toBeDisabled();
  await filter.clear();
  await expect(pack).toHaveValue(PACK_ONE.id);
  await expect(input).toHaveValue(original);
  await pack.selectOption(PACK_TWO.id);
  await expect(input).toHaveValue('');
  await expect(submit).toBeDisabled();
  expect(errors).toEqual([]);
});

test('已有父件的电芯可查原因，供货岗不能提交装配或重复供货', async ({ page }) => {
  const errors = await installMockBackend(page, 'cell-manufacturer');
  await page.goto('/trace');
  await page.getByRole('button', { name: '电芯供货授权' }).click();
  const drawer = page.getByRole('dialog');
  const query = drawer.getByRole('searchbox', { name: '查找组件' });
  await query.fill('no-match');
  await expect(drawer.getByRole('button', { name: '查看不可用原因' })).toHaveCount(0);
  await drawer.getByRole('button', { name: '清除搜索' }).click();
  await expect(query).toHaveValue('');
  await drawer.getByRole('button', { name: '查看不可用原因' }).click();
  await expect(drawer.getByRole('checkbox', { name: '显示不可用组件及原因' })).toBeChecked();
  await expect(drawer.getByText('已经装入本件')).toBeVisible();
  await expect(drawer.getByRole('button', { name: '授权所选电芯' })).toBeDisabled();
  await expect(drawer.getByRole('button', { name: '提交清单变更' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('核心重设计页面在桌面与移动端零横向溢出', async ({ page }) => {
  const errors = await installMockBackend(page, 'pack-custodian');
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    for (const path of ['/identity', '/transfers', '/trace']) {
      const response = await page.goto(path, { waitUntil: 'networkidle' });
      expect(response?.status()).toBe(200);
      await expect(page.locator('main')).toHaveAttribute('data-route', path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Overflow at ${vp.width}x${vp.height} on ${path}`).toBe(false);
    }
  }
  expect(errors).toEqual([]);
});

test('批量授权中断后保留成功、待核对和未发送项，重新打开不会重发', async ({page}) => {
  const errors = await installMockBackend(page, 'cell-manufacturer');
  const cells = Array.from({length:11}, (_,i) => ({
    ...CELL_BOUND, id:`pending-cell-${i}`, parentId:'', state:'REGISTERED', supplyParentId:null, batchId:'batch-1',
  }));
  await page.route('**/api/bff/assets', route => route.fulfill({ json:{assets:[MODULE_BOUND,...cells],indexedBlock:'30'} }));
  const requests: string[] = [];
  await page.route('**/api/bff/commands/assembly-authorizations', route => {
    requests.push(route.request().postDataJSON().requestId);
    return requests.length === 1
      ? route.fulfill({json:{requestId:requests[0],completed:true,stage:'ledger-verified',blockNumber:'29',txId:'test-receipt'}})
      : route.abort();
  });
  const lookups: string[] = [];
  await page.route('**/api/bff/transactions/*', route => {
    lookups.push(new URL(route.request().url()).pathname.split('/').at(-1)!);
    return route.fulfill({json:lookups.length === 1
      ? {requestId:requests[0],completed:true,stage:'ledger-verified',txId:'wrong-receipt'}
      : {requestId:requests[1],completed:false,stage:'rejected',errorCode:'INVALID_SUPPLY'}});
  });
  await page.goto('/trace');
  const open = page.getByRole('button',{name:'电芯供货授权'});
  await open.click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button',{name:'勾选本次匹配的 11 件'}).click();
  await drawer.getByRole('button',{name:'授权所选电芯'}).click();
  await expect(drawer.getByText(/pending-cell-1 · 结果待核对/)).toBeVisible();
  await expect(drawer.getByText(/pending-cell-\d+ · 尚未发送/)).toHaveCount(9);
  await drawer.getByRole('button',{name:'关闭抽屉'}).click();
  await open.click();
  await drawer.getByRole('button',{name:'核对未完成回执'}).click();
  await expect(drawer.getByText(/pending-cell-1 · 结果待核对/)).toBeVisible();
  await expect(drawer).not.toContainText('wrong-receipt');
  await drawer.getByRole('button',{name:'核对未完成回执'}).click();
  expect(lookups).toEqual([requests[1],requests[1]]);
  await expect(drawer.getByText(/pending-cell-1 · rejected · INVALID_SUPPLY/)).toBeVisible();
  await expect(drawer.getByText(/pending-cell-0 · 账本已核验/)).toBeVisible();
  expect(requests.length).toBe(2);
  expect(requests[0]).not.toBe(requests[1]);
  expect(errors).toEqual([]);
});

test('历史放行单按持有方区分存证与实时核验', async ({page}) => {
  const errors = await installMockBackend(page, 'pack-release');
  const queries = new Set<string>();
  await page.route('**/api/bff/releases*', route => {
    const review = new URL(route.request().url()).searchParams.get('review');
    if (review) {
      queries.add(review);
      return route.fulfill({json: {checkedAt:'2026-01-01T00:00:00Z', qualityIssues:[], missingOrgs:[], components:[]}});
    }
    const policy = {version: 1, requiredOrgs:['PackOrgMSP'], highRiskOrgs:['PackOrgMSP'], releaseSeconds:600};
    const packs = [{...PACK_ONE, holderMSP:'RecycleOrgMSP'}, PACK_TWO];
    const releases = packs.map(pack=>({
      id:'rel-'+pack.id, packId:pack.id, requiredOrgs:policy.requiredOrgs, state:'COMPLETED',
      approvals:[], expiresAt:pack.updatedAt, policyVersion:1, risk:{id:'risk-sample', level:'LOW', expiresAt:pack.updatedAt},
    }));
    return route.fulfill({json: {packs, releases, currentPolicy:policy}});
  });
  await page.goto('/approvals');
  const buttons = page.getByRole('button',{name:'核对放行依据'});
  await buttons.first().click();
  await expect(page.getByRole('dialog').getByText('放行存证')).toBeVisible();
  await expect(page.getByRole('button',{name:'重新核验'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(buttons.first()).toBeFocused();
  await buttons.last().click();
  await expect(page.getByText('当前质量门禁预检')).toBeVisible();
  expect([...queries]).toEqual(['rel-'+PACK_TWO.id]);
  expect(errors).toEqual([]);
});

test('相差 1 μΩ 的散点在宽屏和窄屏都能分别点击，详情与下拉同步', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  const measurements = [600, 601, 600].map((resistance_uohm, i) => ({
    asset_id:'close-'+i, batch_id:'sample', capacity_mah:3000, resistance_uohm, voltage_mv:3500,
    temperature_c:25, sourceHash:'close-'+i, createdAt:'2026-01-01T00:00:00Z', analysis:null,
  }));
  await page.route('**/api/bff/inspections', route => route.fulfill({
    json:{measurements,reports:[],inspections:[],riskReady:false},
  }));
  await page.goto('/inspections');
  const points = page.locator('.measurement-point');
  const choice = page.locator('select[aria-label="选择量测记录"]');
  const signingTarget = page.locator('#inspect-target');
  await expect(points).toHaveCount(2);
  const target = await signingTarget.inputValue();
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    await expect(points).toHaveCount(2);
    const ticks = await page.locator('.measurement-gridline span').allTextContents();
    expect(new Set(ticks).size).toBe(5);
    await points.nth(1).click();
    await expect(page.locator('.measurement-detail h3')).toHaveText('close-1');
    await expect(choice).toHaveValue('1');
    await points.first().click();
    await expect(choice).toHaveValue('0');
    await points.first().click();
    await expect(choice).toHaveValue('2');
    await expect(signingTarget).toHaveValue(target);
  }
  expect(errors).toEqual([]);
});

test('离群样本压缩相邻坐标时，数字圆点可逐条切换且保留量测原值', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-auditor');
  const measurements = [600,601,2600].map((resistance_uohm, i) => ({
    asset_id:'wide-'+i, batch_id:'sample', capacity_mah:3000, resistance_uohm, voltage_mv:3500,
    temperature_c:25, sourceHash:'wide-'+i, createdAt:'2026-01-01T00:00:00Z', analysis:null,
  }));
  await page.route('**/api/bff/inspections', route => route.fulfill({
    json:{measurements,reports:[],inspections:[],riskReady:false},
  }));
  await page.goto('/inspections');
  const points = page.locator('.measurement-point');
  await expect(points).toHaveCount(2);
  await expect(points.first()).toHaveAccessibleName(/相邻量测 2 条/);
  await points.first().click();
  await expect(page.locator('.measurement-detail h3')).toHaveText('wide-1');
  await expect(points.first()).toHaveAccessibleName(/601 μΩ/);
  await points.first().press('Enter');
  await expect(page.locator('.measurement-detail h3')).toHaveText('wide-0');
  await points.last().click();
  await expect(page.locator('.measurement-detail h3')).toHaveText('wide-2');
  expect(errors).toEqual([]);
});

test('同坐标量测可逐条浏览，离线不显示零预警，签发对象保持独立', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  const measurements = ['cell-one', 'cell-two'].map(asset_id => ({
    asset_id, batch_id:'sample', capacity_mah:3000, resistance_uohm:600, voltage_mv:3500,
    temperature_c:25, sourceHash:asset_id, createdAt:'2026-01-01T00:00:00Z', analysis:null,
  }));
  await page.route('**/api/bff/inspections', route => route.fulfill({
    json:{measurements, reports:[], inspections:[], riskReady:false},
  }));
  await page.goto('/inspections');
  const point=page.locator('.measurement-point');
  await expect(point).toHaveCount(1);
  await expect(point).toHaveText('2');
  await expect(page.locator('.inspection-stats')).toContainText('未评估');
  await expect(page.locator('.inspection-stats')).not.toContainText('0 预警');
  const selection = page.locator('#inspect-target');
  await expect(selection).not.toHaveValue('');
  const target=await selection.inputValue();
  await point.click();
  await expect(page.locator('.measurement-detail h3')).toHaveText('cell-two');
  await expect(selection).toHaveValue(target);
  await point.press('Enter');
  await expect(page.locator('.measurement-detail h3')).toHaveText('cell-one');
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.measurement-gridline span').first()).toHaveCSS('white-space','nowrap');
  await expect(page.locator('.measurement-status')).toHaveText('未评估');
  expect(errors).toEqual([]);
});

test('窄屏报告台账完整展示编号和按钮，已撤权的机构不再提示重复撤回', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  const id = 'inspection-long-reference-2026';
  const at = '2026-11-18T00:00:00Z';
  const assetId = 'cell-with-a-long-asset-id';
  await page.route('**/api/bff/inspections', route => route.fulfill({ json: {
    measurements: [], riskReady: false,
    reports: [{ id, assetId, version: 1, ownerMSP: 'LabOrgMSP', grants: [{granteeMSP:'CellOrgMSP', revokedAt:at}] }],
    inspections: [{ id, assetId, version: 1, result: 'QC_PASSED', reportHash: 'a'.repeat(64), signerMSP: 'LabOrgMSP', at }],
  }}));
  await page.route('**/api/bff/reports/*/content', route => route.fulfill({json:{ allowed:false }}));
  await page.setViewportSize({width:390,height:844});
  await page.goto('/inspections');
  await page.getByRole('link',{name:'报告台账'}).click();
  const ledger = page.locator('#inspection-ledger');
  await expect(ledger.getByText(id, {exact:true})).toBeVisible();
  await expect(ledger.getByText('已撤权 CellOrg')).toBeVisible();
  await expect(ledger.getByRole('button', {name:/撤回/})).toHaveCount(0);
  const list = ledger.locator('.work-ledger');
  expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await list.locator('tbody td').first().evaluate(el => el.clientWidth)).toBeGreaterThan(250);
  await ledger.getByRole('searchbox').fill('no-match');
  await ledger.getByRole('button', {name:'清除筛选'}).click();
  await ledger.getByRole('button', {name:'解密读取'}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/访问被拦截/)).toBeVisible();
  await expect(dialog.getByRole('link', {name:'前往联合审批中心'})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('报告读取区分服务异常、无权读取和成功，关闭后迟到的响应不会重新展开', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  const id = 'report-readback';
  const assetId = 'cell-local';
  await page.route('**/api/bff/inspections', r => r.fulfill({json:{
    measurements:[], riskReady:false,
    reports:[{id,assetId,version:1,ownerMSP:'LabOrgMSP',grants:[]}],
    inspections:[{id,assetId,version:1,result:'QC_PASSED',reportHash:'a'.repeat(64),signerMSP:'LabOrgMSP',at:'2026-11-01T00:00:00Z'}],
  }}));
  let status = 503;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/bff/reports/*/content', async route => {
    if (status === 0) await delayed;
    return route.fulfill(status === 200 || status === 0
      ? {json:{allowed:true, reportId:id, content:{result:'sample-summary'}, actor:'hidden-envelope'}}
      : {status, json:{allowed:false}});
  });
  await page.goto('/inspections');
  const open = page.getByRole('button',{name:'解密读取'});
  const dialog = page.getByRole('dialog');
  await open.click();
  await expect(dialog.getByRole('alert')).toContainText('报告读取失败');
  await expect(dialog.getByText(/访问被拦截/)).toHaveCount(0);
  status = 200;
  await dialog.getByRole('button',{name:'重试读取'}).click();
  await expect(dialog.locator('pre')).toContainText('sample-summary');
  await expect(dialog.locator('pre')).not.toContainText('hidden-envelope');
  await dialog.getByRole('button',{name:'关闭抽屉'}).click();
  status = 403;
  await open.click();
  await expect(dialog.getByRole('alert')).toContainText('访问被拦截');
  await expect(dialog.locator('pre')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);
  await page.getByRole('button', {name:'刷新',exact:true}).click();
  await expect(open).toBeVisible();
  status = 0;
  const requested = page.waitForRequest('**/api/bff/reports/*/content');
  await open.click();
  await requested;
  await expect(dialog.getByRole('status')).toBeVisible();
  await page.keyboard.press('Escape');
  release();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('量测入口保留零度和小数，拦住空值、越界和不能筛查的电芯', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  const cell = {...CELL_BOUND, batchId:'batch-1'};
  const assets = [{...cell,id:'no-batch',batchId:null},{...cell,id:'sodium',chemistry:'SODIUM_ION'},cell];
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets}}));
  await page.route('**/api/bff/inspections',r=>r.fulfill({json:{measurements:[],reports:[],inspections:[],riskReady:false}}));
  const sent: unknown[] = [];
  await page.route('**/api/bff/imports/measurements',r=>{
    sent.push(r.request().postDataJSON().rows[0]);
    return r.abort();
  });
  await page.goto('/inspections');
  await page.getByRole('button',{name:/签名 CSV 导入/}).click();
  const select = page.getByLabel('选择待检测电芯（含批次）');
  const send = page.getByRole('button',{name:'签名导入 CSV 量测并 AI 筛查'});
  await expect(select).toHaveValue(cell.id);
  await expect(select.locator('option')).toHaveCount(2);
  await select.selectOption('sodium');
  await expect(send).toBeDisabled();
  await expect(page.getByText(/量测筛查仅支持/)).toBeVisible();
  await select.selectOption(cell.id);
  for(const [label,invalid,valid] of [['温度 (℃)','','0'],['电压 (mV)','10001','3300'],['内阻 (uOhm)','0','600.5'],['容量 (mAh)','-1','3000.1']]){
    const input = page.getByLabel(label);
    await input.fill(invalid);
    await expect(send).toBeDisabled();
    await input.fill(valid);
    await expect(send).toBeEnabled();
  }
  expect(sent).toEqual([]);
  await send.click();
  await expect(page.getByText(/未收到量测导入回执/)).toBeVisible();
  expect(sent).toEqual([expect.objectContaining({asset_id:cell.id,chemistry:'TERNARY',capacity_mah:3000.1,resistance_uohm:600.5,temperature_c:0})]);
  expect(errors).toEqual([]);
});

test('回收交接员在 320px 下可查看跨机构交接及展开的凭证', async ({page}) => {
  const errors = await installMockBackend(page, 'recycle-custodian');
  const transfer = {
    id:'handoff-001', packId:PACK_ONE.id, fromMSP:'CellOrgMSP', toMSP:'RecycleOrgMSP',
    receiptHash:'b'.repeat(64), state:'COMMITTED', assetVersion:7, expiresAt:'2026-11-19T00:00:00Z',
    senderId:'cell-operator', receiverId:'recycle-custodian', txId:'a'.repeat(64), blockNumber:'35',
    pack:{...PACK_ONE, holderMSP:'RecycleOrgMSP'},
  };
  await page.route('**/api/bff/transfers', route => route.fulfill({json:{transfers:[transfer],packs:[]}}));
  await page.setViewportSize({width:320,height:844});
  await page.goto('/transfers');
  const record = page.locator('.handoff-record');
  await record.locator('.handoff-receipts summary').click();
  await expect(record.locator('.handoff-receipts[open]')).toBeVisible();
  await expect(record.locator('.handoff-owners')).toBeVisible();
  await record.locator('.handoff-receipts summary').click();
  await expect(record.locator('.handoff-owners')).toBeHidden();
  await expect(record.locator('.handoff-endpoints')).toContainText('退役回收企业');
  await page.locator('.handoff-flows summary').click();
  await expect(page.locator('.handoff-flows li')).toContainText('已完成 1 笔');
  await record.locator('.handoff-receipts summary').click();
  expect(await record.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  expect(errors).toEqual([]);
});

test('生命周期切包保持选择框位置，链上记录逐页完整且筛选不丢焦点', async ({ page }) => {
  const errors = await installMockBackend(page, 'pack-operator');
  const extra = Array.from({length: 5}, (_, i) => ({
    ...PACK_TWO, id: `extra-${i}`, code: PACK_TWO.code.slice(0, -2) + '3' + i,
  }));
  let catalogs = 0;
  await page.route('**/api/bff/assets', route => {
    catalogs++;
    return route.fulfill({json: {assets: [PACK_ONE, PACK_TWO, ...extra]}});
  });
  await page.route('**/api/bff/battery?*', route => {
    if (new URL(route.request().url()).searchParams.get('code') !== PACK_TWO.code) return route.fallback();
    const battery = {...PACK_TWO, version: 13, state: 'PROCESSED', statusLabel: '已报废', holderMSP: 'RecycleOrgMSP'};
    const history = Array.from({length: 13}, (_, i) => ({
      txId: `transaction-${i}`, at: battery.updatedAt, value: {...battery, version: 13 - i},
    }));
    const edges = history.map((row, i) => ({
      id: 'link-' + i, revision: i + 1, childId: 'module-' + i, parentId: battery.id, txId: row.txId,
    }));
    return route.fulfill({json: {
      codeValid: true, rawCode: battery.code, registered: true, battery, health: {allowed:false}, history, edges,
    }});
  });
  await page.setViewportSize({width: 1440, height: 880});
  await page.goto('/identity?code=' + PACK_ONE.code);
  const target = page.locator('#lifecycle-target-pack');
  const filter = page.getByLabel('筛选可推进生命周期的电池包');
  const evidence = page.locator('.evidence-card');
  const nav = evidence.getByRole('navigation', {name:'链上证据分页'});
  const top = () => target.evaluate(el => Math.round(el.getBoundingClientRect().top));
  await filter.fill('no-such-pack');
  await expect(filter).toBeFocused();
  await expect(target).toHaveValue(PACK_ONE.id);
  await filter.fill('beta');
  await expect(filter).toBeFocused();
  await page.locator('#lifecycle-event-time').fill('2026-01-01T00:00:00Z');
  await target.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
  await target.focus();
  const before = await top();
  const catalogCount = catalogs;
  await target.selectOption(PACK_TWO.id);
  await expect(page.locator('#id-summary')).toContainText(PACK_TWO.id);
  await expect(target).toBeFocused();
  await expect(page.locator('#lifecycle-event-time')).toHaveCount(0);
  await expect(target.locator('option[value="pack-beta"]')).toHaveCount(0);
  expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1);
  await expect(nav).toContainText(/13 条记录.*1 \/ 4 页/);
  const versions: string[] = [];
  for (let i = 0; i < 4; i++) {
    if (i) await nav.getByText('下一页').click();
    versions.push(...await evidence.locator('.evidence-row .mono.font-bold').allTextContents());
  }
  expect(versions).toEqual(Array.from({length:13}, (_, i) => 'v' + (13-i)));
  await expect(nav.getByText('下一页')).toBeDisabled();
  await nav.getByText('上一页').click();
  await expect(evidence.locator('.evidence-row').first()).toContainText('v5');
  await evidence.getByRole('button', {name:/装配关系/}).click();
  await expect(nav).toContainText('1 / 4 页');
  await nav.getByText('下一页').click();
  await expect(evidence).toContainText('module-4');
  await evidence.getByRole('button', {name:/日期更正/}).click();
  await expect(nav).toHaveCount(0);
  await evidence.getByRole('button', {name:/状态变更历史/}).click();
  await expect(nav).toContainText('1 / 4 页');
  await nav.getByText('下一页').click();
  await filter.clear();
  await page.setViewportSize({width: 390, height: 844});
  await target.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
  const mobileTop = await top();
  await target.selectOption(PACK_ONE.id);
  await expect(page.locator('#id-summary')).toContainText(PACK_ONE.id);
  expect(Math.abs(await top() - mobileTop)).toBeLessThanOrEqual(1);
  await expect(nav).toHaveCount(0);
  await expect(evidence.locator('.evidence-row')).toHaveCount(1);
  await target.selectOption(PACK_TWO.id);
  await expect(nav).toContainText('1 / 4 页');
  expect(catalogs).toBe(catalogCount);
  await expect(page).toHaveURL('/identity?code=' + PACK_TWO.code);
  await page.reload();
  await expect(page.locator('#id-summary')).toContainText(PACK_TWO.id);
  await expect(target).toHaveValue('');
  await expect(target.locator('option[value="pack-beta"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  expect(errors).toEqual([]);
});

test('证据缺失区分接口故障、拒绝访问和真实空记录，原位重试保留编辑内容', async ({page}) => {
  const errors = await installMockBackend(page,'pack-operator');
  let mode: 'partial' | 'offline' | 'online' = 'partial';
  await page.route('**/api/bff/battery?*', route => {
    if (mode === 'offline') return route.abort();
    if (mode === 'online') return route.fallback();
    return route.fulfill({json:{
      codeValid:true, rawCode:PACK_ONE.code, registered:true, battery:PACK_ONE, history:[], inspections:[], edges:[], corrections:[],
      evidenceReadErrors:{history:503,inspections:null,edges:403,corrections:503},
    }});
  });
  await page.goto('/identity?code='+PACK_ONE.code);
  const evidence = page.locator('.evidence-card');
  const tab = (name:RegExp) => evidence.getByRole('button',{name});
  await expect(tab(/状态变更历史 \(—\)/)).toBeVisible();
  await expect(evidence.getByRole('alert')).toContainText('记录数未知');
  await expect(evidence.getByText('暂无状态变更记录')).toHaveCount(0);
  await tab(/质检版本 \(0\)/).click();
  await expect(evidence.getByText('暂无直接质检签发记录')).toBeVisible();
  await expect(tab(/装配关系/)).toHaveCount(0);
  await expect(evidence.getByRole('alert')).toHaveCount(0);
  await expect(tab(/重试/)).toHaveCount(0);
  await tab(/日期更正/).click();
  await expect(evidence.getByRole('alert')).toContainText('记录数未知');
  await expect(evidence.getByRole('button',{name:'发起日期更正申请'})).toHaveCount(0);
  await tab(/状态变更历史/).click();
  const input = page.getByLabel('电池编码',{exact:true});
  await input.fill('DRAFT');
  mode = 'offline';
  await tab(/重试读取证据/).click();
  await expect(evidence.getByRole('alert')).toContainText('重新读取失败');
  await expect(page.locator('#id-summary')).toContainText(PACK_ONE.id);
  mode = 'online';
  await tab(/重试读取证据/).click();
  await expect(tab(/状态变更历史 \(1\)/)).toHaveAttribute('aria-pressed','true');
  await expect(evidence.getByRole('alert')).toHaveCount(0);
  await expect(input).toHaveValue('DRAFT');
  await expect(page).toHaveURL('/identity?code='+PACK_ONE.code);
  expect(errors).toEqual([]);
});

test('切包请求乱序和限流时保持档案、操作对象和地址一致', async ({ page }) => {
  const errors = await installMockBackend(page, 'pack-operator');
  let release!: () => void;
  const stalled = new Promise<void>(resolve => {release = resolve;});
  let attempts = 0;
  await page.route('**/api/bff/battery?*', async route => {
    if (!route.request().url().endsWith(PACK_TWO.code)) return route.fallback();
    if (++attempts === 1) await stalled;
    else if (attempts === 2) return route.fulfill({status: 429, json: {}});
    return route.fallback();
  });
  await page.goto('/identity?code=' + PACK_ONE.code);
  const target = page.locator('#lifecycle-target-pack');
  const summary = page.locator('#id-summary');
  const url = '**/api/bff/battery?code=' + PACK_TWO.code;
  const started = page.waitForRequest(url);
  const cancelled = page.waitForEvent('requestfailed', req => req.url().endsWith('code='+PACK_TWO.code));
  await target.selectOption(PACK_TWO.id);
  await expect(target).toHaveValue(PACK_TWO.id);
  await expect(page.getByText('正在读取电池包档案…')).toBeVisible();
  await expect(page.locator('#lifecycle-event-select')).toBeDisabled();
  await started;
  await target.selectOption(PACK_ONE.id);
  release();
  await cancelled;
  await expect(target).toHaveValue(PACK_ONE.id);
  await expect(summary).toContainText(PACK_ONE.id);
  await target.selectOption(PACK_TWO.id);
  await expect(page.getByText(/切换过于频繁/)).toBeVisible();
  await expect(target).toHaveValue(PACK_ONE.id);
  await expect(summary).toContainText(PACK_ONE.id);
  await expect(page).toHaveURL('/identity?code=' + PACK_ONE.code);
  await target.selectOption(PACK_TWO.id);
  await expect(summary).toContainText(PACK_TWO.id);
  await expect(page.getByText(/切换过于频繁/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('装配组件跨页勾选、搜索和取消时保留完整选择', async ({page}) => {
  const errors = await installMockBackend(page, 'cell-manufacturer');
  const cells = Array.from({length:11}, (_, i) => ({
    ...CELL_BOUND, id:`item-${i}`, parentId:'', state:'REGISTERED', supplyParentId:null, batchId:'batch-1',
  }));
  await page.route('**/api/bff/assets', route => route.fulfill({json:{assets:[MODULE_BOUND,...cells]}}));
  await page.goto('/trace');
  await page.getByRole('button',{name:'电芯供货授权'}).click();
  const drawer = page.getByRole('dialog');
  const pages = drawer.getByRole('navigation', {name:'备选组件分页'});
  await drawer.locator('[data-asset="item-0"] input').check();
  await pages.getByText('下一页').click();
  await drawer.locator('[data-asset="item-4"] input').check();
  await pages.getByText('上一页').click();
  await expect(drawer.locator('[data-asset="item-0"] input')).toBeChecked();
  const search = drawer.getByRole('searchbox',{name:'查找组件'});
  await search.fill('item-4');
  await expect(pages).toHaveCount(0);
  await expect(drawer.locator('[data-asset="item-4"] input')).toBeChecked();
  await search.clear();
  await drawer.getByRole('button',{name:'勾选本次匹配的 11 件'}).click();
  await drawer.getByText('查看已选的 11 件').click();
  await drawer.getByRole('navigation',{name:'已选组件分页'}).getByText('下一页').click();
  await drawer.getByRole('button',{name:'取消选择 item-10'}).click();
  await expect(drawer.getByText('查看已选的 10 件')).toBeVisible();
  expect(errors).toEqual([]);
});

test('批次目录出错时仍可按包追溯，分别重试并保留选中对象', async ({page}) => {
  const errors = await installMockBackend(page, 'pack-operator');
  let batchesDown = true;
  let traceDown = true;
  let assetLoads = 0;
  let queries = 0;
  await page.route('**/api/bff/assets', route => { assetLoads++; return route.fallback(); });
  await page.route('**/api/bff/batches', route => batchesDown ? route.fulfill({status:503,json:{}}) : route.fallback());
  await page.route('**/api/bff/trace?*', route => {
    queries++;
    return traceDown ? route.fulfill({status:503,json:{}}) :
      route.fulfill({json:{mode:'asset',asset:PACK_ONE,ancestry:[]}});
  });
  await page.goto('/trace');
  await expect(page.getByText(/批次目录读取失败/)).toBeVisible();
  await page.getByRole('button',{name:'PACK → 电芯'}).click();
  await expect(page.getByText(/谱系读取失败/)).toBeVisible();
  await expect(page.getByText('暂无可展示的谱系节点')).toHaveCount(0);
  const initialLoads = assetLoads;
  batchesDown = false;
  await page.getByRole('button',{name:'重试目录'}).click();
  await expect(page.getByRole('button',{name:'批次影响范围'})).toBeEnabled();
  await expect(page.getByLabel('反向追溯电池包')).toHaveValue(PACK_ONE.id);
  expect(assetLoads).toBe(initialLoads);
  expect(queries).toBe(1);
  traceDown = false;
  await page.getByRole('button',{name:'重试追溯'}).click();
  await expect(page.locator('.trace-summary')).toContainText(PACK_ONE.code);
  await expect(page).toHaveURL('/trace?assetId=pack-alpha&view=reverse');
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  expect(queries).toBe(2);
  expect(errors).toEqual([]);
});

test('谱系切换只查询一次目标，反向追溯刷新后仍指向当前包', async ({page}) => {
  const errors = await installMockBackend(page, 'pack-operator');
  const calls: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (/\/api\/bff\/(assets|batches|trace)$/.test(url.pathname)) calls.push(url.pathname + url.search);
  });
  await page.route('**/api/bff/trace?*', route => {
    const id = new URL(route.request().url()).searchParams.get('assetId');
    if (!id) return route.fallback();
    const asset = id === PACK_TWO.id ? PACK_TWO : PACK_ONE;
    return route.fulfill({json:{mode:'asset', asset, ancestry:[]}});
  });
  await page.goto('/trace');
  await page.getByRole('button',{name:'PACK → 电芯'}).click();
  const target = page.getByLabel('反向追溯电池包');
  await expect(page.locator('.trace-summary')).toContainText(PACK_ONE.code);
  calls.length = 0;
  await target.selectOption(PACK_TWO.id);
  await expect(page.locator('.trace-summary')).toContainText(PACK_TWO.code);
  await expect(page).toHaveURL('/trace?assetId=pack-beta&view=reverse');
  expect(calls).toEqual(['/api/bff/trace?assetId=pack-beta&view=reverse']);
  await page.reload();
  await expect(target).toHaveValue(PACK_TWO.id);
  await expect(page.locator('.trace-summary')).toContainText(PACK_TWO.code);
  expect(errors).toEqual([]);
});

test('检测员调查按证据步数推进，模型不可用时保留本地核验，网络异常不回显底层错误', async ({page}) => {
  const errors = await installMockBackend(page,'lab-inspector');
  const baseline = {cells:1,needsReview:['cell-bound'],current:[{packId:'pack-alpha'}],historical:[],indexedBlock:'720',uncertainPaths:0};
  const step = {id:'S1',tool:'trace_current',count:1,facts:[{cellId:'cell-bound',packId:'pack-alpha'}],latencyMs:10,usage:null};
  let mode:'offline'|'unavailable'|'ok' = 'offline';
  const sequence:string[]=[];
  await page.route('**/api/bff/investigations', route => {
    const body = route.request().postDataJSON();
    sequence.push(body.action==='advance' ? 'step-'+body.expectedSteps : body.action);
    if(mode==='offline') return route.abort();
    const id='isolated-task';
    if(body.action==='open') return route.fulfill({json:{id,state:'ready',baseline}});
    if(mode==='unavailable') return route.fulfill({json:{id,state:'unavailable',failure:'AI_NOT_CONFIGURED'}});
    if(body.expectedSteps===0) return route.fulfill({json:{id,state:'ready',steps:[step]}});
    return route.fulfill({json:{id,state:'complete',steps:[step],report:{
      suggestion:'转交复核',references:['S1'],currentPacks:['pack-alpha'],historicalOnly:null,
    }}});
  });
  await page.setViewportSize({width:320,height:750});
  await page.goto('/trace');
  const region = page.getByRole('region',{name:'批次安全调查'});
  const start = region.getByRole('button',{name:'授权并调查此批次'});
  await start.click();
  await expect(region.getByRole('status')).toContainText('未取得调查结果');
  await expect(region).not.toContainText('Failed to fetch');
  mode='unavailable';
  await start.click();
  await expect(region.getByRole('status')).toContainText('外部模型尚未配置');
  await expect(region).toContainText('确定性核验 · 区块 720');
  await region.getByLabel('调查目标').selectOption('current_installation');
  mode='ok';
  await start.click();
  await expect(region).toContainText('历史和召回未评估');
  await region.getByText(/S1 · 追溯当前装配/).click();
  await expect(region.getByText('cell-bound → pack-alpha')).toBeVisible();
  await region.getByText('查看记录标识与交易依据').click();
  await expect(region.locator('pre')).toContainText('pack-alpha');
  expect(sequence).toEqual(['open','open','step-0','open','step-0','step-1']);
  expect(await region.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('独立复检员取消调查时阻止旧响应提前解锁，不自动请求下一个步骤', async ({page}) => {
  const errors = await installMockBackend(page,'lab-auditor');
  const id='cancel-test';
  const actions:string[]=[];
  let finishStep!:()=>void, finishCancel!:()=>void;
  const step = new Promise<void>(resolve=>{finishStep=resolve;});
  const cancel = new Promise<void>(resolve=>{finishCancel=resolve;});
  await page.route('**/api/bff/investigations',async route=>{
    const {action}=route.request().postDataJSON();
    actions.push(action);
    if(action==='open') return route.fulfill({json:{id,state:'ready'}});
    if(action==='cancel'){
      await cancel;
      return route.fulfill({json:{id,state:'cancelled',failure:'USER_CANCELLED'}});
    }
    await step;
    return route.fulfill({json:{id,state:'ready',steps:[{id:'S1',tool:'trace_current',count:0,facts:[]}]}}).catch(()=>{});
  });
  await page.goto('/trace');
  const region=page.getByRole('region',{name:'批次安全调查'});
  try{
    await region.getByRole('button',{name:'授权并调查此批次'}).click();
    await expect.poll(()=>actions.slice()).toEqual(['open','advance']);
    await region.getByRole('button',{name:'取消调查'}).click();
    await expect.poll(()=>actions.slice()).toEqual(['open','advance','cancel']);
    finishStep();
    await expect(region.getByRole('button',{name:'正在取消…'})).toBeDisabled();
    await expect(region.getByLabel('调查目标')).toBeDisabled();
    await expect(region.getByRole('button',{name:'调查中…'})).toBeDisabled();
    finishCancel();
    await expect(region.getByRole('status')).toContainText('用户已取消');
    await expect(region.getByRole('button',{name:'授权并调查此批次'})).toBeEnabled();
    expect(actions).toEqual(['open','advance','cancel']);
    expect(errors).toEqual([]);
  }finally{
    finishStep();
    finishCancel();
  }
});

test('独立复检可单独重试批次和报告，未收到提交回执时先核对版本', async ({page})=>{
  const errors = await installMockBackend(page,'lab-auditor');
  let batchesOffline = true;
  await page.route('**/api/bff/batches',r=>batchesOffline ? r.fulfill({status:503,json:{}}) : r.fallback());
  await page.route('**/api/bff/inspections',r=>r.fulfill({json:{measurements:[],reports:[],inspections:[],riskReady:false}}));
  let offline = true;
  await page.route('**/api/bff/inspections?subject=*',r=>offline ? r.fulfill({status:503,json:{}}) : r.fulfill({json:{
    state:{quality:'QC_REJECTED',inspectionVersion:2},proposal:null,reports:[],
  }}));
  let requests = 0;
  let proposalId='';
  await page.route('**/api/bff/commands/retest-proposals',r=>{
    requests++;
    const body=r.request().postDataJSON();
    expect(body.expectedActor).toBe('lab-auditor');
    proposalId=body.requestId;
    return r.abort();
  });
  await page.goto('/inspections');
  const panel = page.locator('.quality-review');
  await expect(panel.getByRole('alert')).toContainText('批次列表读取失败');
  batchesOffline = false;
  await panel.getByRole('button',{name:'重试批次'}).click();
  await panel.getByLabel('质检对象').selectOption('batch:batch-1');
  const retry = panel.getByRole('button',{name:'重试读取报告'});
  await expect(panel.getByRole('alert')).toContainText('无法读取当前报告版本');
  offline = false;
  await retry.click();
  const note = panel.getByLabel('检测说明或复检理由');
  await note.fill('等待复核的依据');
  await expect(panel.getByRole('combobox',{name:'检测结论'})).toHaveCount(0);
  const propose = panel.getByRole('button',{name:'提出复检'});
  await propose.click();
  await expect(panel.getByRole('alert')).toContainText('未收到提交回执');
  expect(proposalId).toBeTruthy();
  await expect(panel.getByRole('alert')).toContainText(proposalId);
  await expect(propose).toHaveCount(0);
  await retry.click();
  await expect(note).toHaveValue('等待复核的依据');
  await expect(propose).toBeDisabled();
  await page.route('**/api/bff/transactions/'+proposalId, r=>r.fulfill({json:{
    requestId:proposalId,stage:'ledger-verified',completed:true,txId:'proposal-tx',
  }}));
  await page.route('**/api/bff/inspections?subject=*',r=>r.fulfill({json:{
    state:{quality:'QC_REJECTED',inspectionVersion:2},proposal:{version:2,proposedTx:'proposal-tx',proposer:'test'},reports:[],
  }}));
  await panel.getByRole('button',{name:'按单号核对回执'}).click();
  const proof = panel.getByText('待独立复检 · 查看提议凭证');
  await expect(proof).toBeVisible();
  await proof.click();
  await expect(panel.getByText('提议交易 proposal-tx', {exact:true})).toBeVisible();
  await expect(note).toHaveCount(0);
  await expect(propose).toHaveCount(0);
  expect(requests).toBe(1);
  expect(errors).toEqual([]);
});

test('质检对象切换重置报告页码与上个对象的说明', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  await page.route('**/api/bff/inspections', route => route.fulfill({
    json:{measurements:[], reports:[], inspections:[], riskReady:false},
  }));
  await page.route('**/api/bff/inspections?subject=*', route => {
    const subject = new URL(route.request().url()).searchParams.get('subject');
    const reports = Array.from({length: subject === PACK_ONE.id ? 7 : 1}, (_, i) => ({
      id: 'report-' + i, version: i + 1, result: 'QC_PASSED', txId: 'tx-' + i, reportHash: 'hash-' + i,
    }));
    return route.fulfill({json:{
      state:{quality:'QC_PASSED',inspectionVersion: reports.length}, reports, retests:[], proposal:null,
    }});
  });
  await page.goto('/inspections');
  const form = page.locator('.quality-review');
  const target = form.getByLabel('质检对象');
  await target.selectOption(PACK_ONE.id);
  const pages = form.getByRole('navigation',{name:'质检报告分页'});
  await pages.getByText('下一页').click();
  await expect(form.locator('summary')).toHaveText(/v7/);
  await form.getByLabel('检测说明或复检理由').fill('只属于第一份报告');
  await target.selectOption(PACK_TWO.id);
  await expect(form.locator('summary')).toHaveText(/v1/);
  await expect(form.getByLabel('检测说明或复检理由')).toHaveValue('');
  await expect(pages).toHaveCount(0);
  await target.selectOption(PACK_ONE.id);
  await expect(pages).toContainText('1 / 2 页');
  expect(errors).toEqual([]);
});

test('台账区分服务故障与空数据，重试时保留手动输入，窄屏可见完整电池码',async ({page})=>{
  const errors = await installMockBackend(page, 'pack-operator');
  let status = 503;
  await page.route('**/api/bff/assets', route => status === 200 ? route.fallback()
    : route.fulfill({status, json:{code:'DEPENDENCY_UNAVAILABLE'}}));
  await page.setViewportSize({width:320,height:820});
  await page.goto('/identity');
  const ledger = page.locator('#id-ledger');
  await expect(ledger.getByRole('alert')).toContainText('记录加载失败');
  await expect(ledger.getByRole('table')).toHaveCount(0);
  const input = page.getByRole('textbox',{name:'电池编码',exact:true});
  await input.fill(PACK_TWO.code);
  status = 200;
  await ledger.getByRole('button',{name:'重试加载'}).click();
  await expect(ledger.locator('tbody tr')).toHaveCount(4);
  await expect(input).toHaveValue(PACK_TWO.code);
  await expect(ledger.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button',{name:'按码查询'}).click();
  await expect(page).toHaveURL(new RegExp('code=' + PACK_TWO.code));
  for(const width of [320,360,390,640,700,740,768,1024]){
    await page.setViewportSize({width,height:820});
    for(const code of [PACK_TWO.code, PACK_TWO.code+'T123456']){
      await input.fill(code);
      await expect.poll(()=>input.evaluate(el=>el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const label=await page.locator('#identity-code-length').boundingBox();
      const field=await input.boundingBox();
      if (label!.y < field!.y + field!.height) {
        const padding = await input.evaluate(el => parseFloat(getComputedStyle(el).paddingRight));
        expect(label!.x).toBeGreaterThanOrEqual(field!.x + field!.width - padding - 1);
        expect(label!.x + label!.width).toBeLessThanOrEqual(field!.x + field!.width + 1);
      }
    }
  }
  await page.route('**/api/bff/assets',route=>route.fulfill({json:{assets:[]}}));
  await page.goto('/identity');
  await expect(ledger.getByText('台账中暂无电池资产。')).toBeVisible();
  await expect(ledger.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('档案提交校验 · 仅允许持有方按有效顺序登记事件，断网保留请求号', async ({page}) => {
  const errors = await installMockBackend(page,'pack-operator');
  const sent: {requestId:string; expectedActor:string; data:{assetId:string}}[] = [];
  await page.route('**/api/bff/commands/*', route => {
    sent.push(route.request().postDataJSON());
    return route.abort();
  });
  await page.goto('/identity?code='+PACK_ONE.code);
  const select = page.locator('#lifecycle-event-select');
  const submit = select.locator('xpath=ancestor::form').locator('button[type=submit]');
  await expect(select).toHaveValue('retirements');
  await expect(submit).toBeEnabled();
  await expect(select.locator('option')).toHaveCount(1);
  await expect(select.locator('option[value="installations"]')).toHaveCount(0);
  const time = page.locator('#lifecycle-event-time');
  for (const bad of ['2025-02-29T12:00:00Z','2024-02-28T00:00:00Z','2099-12-31T00:00:00Z','2025-01-01']) {
    await time.fill(bad);
    await expect(submit).toBeDisabled();
  }
  await time.fill('2025-01-01T00:00:00Z');
  await submit.click();
  await expect(page.getByRole('alert').filter({hasText:'未收到'})).toContainText('单号');
  await expect(submit).toBeDisabled();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({expectedActor:'pack-operator',data:{assetId:PACK_ONE.id}});
  expect(sent[0].requestId).toBeTruthy();
  await expect(page.getByRole('alert').filter({hasText:'未收到'})).toContainText(sent[0].requestId);
  await page.route('**/api/bff/battery?*', route => route.fulfill({json:{
    registered:true, codeValid:true, rawCode:PACK_TWO.code, battery:{...PACK_TWO,holderMSP:'CellOrgMSP'},
    history:[],inspections:[],edges:[],corrections:[],
  }}));
  await page.locator('#lifecycle-target-pack').selectOption(PACK_TWO.id);
  await expect(page.locator('#id-summary')).toContainText(PACK_TWO.id);
  await expect(select).toHaveCount(0);
  await expect(page.locator('#lifecycle-target-pack option[value="pack-beta"]')).toHaveCount(0);
  await expect(page.getByText(/仅当前持有方/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('档案提交校验 · 报废时间更改必须重新确认，首次确认不发出请求', async ({page}) => {
  const errors = await installMockBackend(page,'recycle-recycler');
  let sent = 0;
  await page.route('**/api/bff/commands/*', route => { sent++; return route.abort(); });
  await page.route('**/api/bff/battery?*', route => route.fulfill({json:{
    registered:true,codeValid:true,rawCode:PACK_ONE.code,history:[],inspections:[],edges:[],corrections:[],
    battery:{...PACK_ONE,state:'RECEIVED_FOR_RECYCLING',holderMSP:'RecycleOrgMSP',
      retiredAt:'2024-04-01T00:00:00Z',recyclingReceivedAt:'2024-04-10T00:00:00Z'},
  }}));
  await page.goto('/identity?code='+PACK_ONE.code);
  const initial = page.getByRole('button',{name:/以 recycle-recycler 提交事件/});
  await initial.click();
  await expect(page.getByRole('button',{name:/再次点击确认正式报废/})).toBeVisible();
  await page.locator('#lifecycle-event-time').fill('2024-04-12T01:00:00Z');
  await expect(initial).toBeVisible();
  await initial.click();
  await expect(page.getByRole('button',{name:/再次点击确认正式报废/})).toBeVisible();
  expect(sent).toBe(0);
  expect(errors).toEqual([]);
});

test('档案提交校验 · 建档阻止跨机构和错误寿命，原料回执丢失不创建下游批次', async ({page}) => {
  const errors = await installMockBackend(page,'cell-manufacturer');
  const commands: string[] = [];
  let lotRequest = '';
  await page.route('**/api/bff/transactions/*', route => {
    expect(route.request().method()).toBe('GET');
    expect(new URL(route.request().url()).pathname.split('/').at(-1)).toBe(lotRequest);
    return route.fulfill({json:{requestId:lotRequest,stage:'ledger-verified',completed:true,txId:'lot-tx'}});
  });
  await page.route('**/api/bff/commands/*', route => {
    commands.push(new URL(route.request().url()).pathname);
    const {requestId}=route.request().postDataJSON();
    if (commands.length === 1) {lotRequest=requestId; return route.abort();}
    return route.fulfill({json:{requestId,completed:true,stage:'ledger-verified',txId:'batch-tx'}});
  });
  await page.goto('/identity?code='+CELL_BOUND.code);
  await page.getByRole('button', {name:/新建批次 \/ 24 位码建档/}).click();
  const submit = page.getByRole('button',{name:/写入 24 位标准/});
  const kind = page.locator('#reg-kind');
  await expect(kind.locator('option[value="MODULE"], option[value="PACK"]')).toHaveCount(0);
  await expect(kind).toHaveValue('CELL');
  await page.locator('#reg-batch-id').fill('batch-1');
  for (const life of ['','0','1.5','1201']) {
    await page.locator('#reg-life').fill(life);
    await expect(submit).toBeDisabled();
  }
  await page.locator('#reg-life').fill('1200');
  await expect(submit).toBeEnabled();
  await page.locator('#reg-mfg-date').fill('2025-02-29');
  await expect(submit).toBeDisabled();
  await page.locator('#reg-mfg-date').fill('2025-02-28');
  await page.locator('#reg-code').fill(PACK_ONE.code);
  await expect(submit).toBeDisabled();
  await page.getByRole('button',{name:'重新生成流水号'}).click();
  await expect(submit).toBeEnabled();
  await page.getByRole('button',{name:'提交并创建生产批次'}).click();
  await expect(page.getByRole('alert').filter({hasText:'未收到'})).toContainText('单号');
  await expect(page.getByRole('button',{name:'提交并创建生产批次'})).toBeDisabled();
  expect(commands).toEqual(['/api/bff/commands/material-lots']);
  await page.getByRole('button',{name:'按单号核对回执'}).click();
  const resume = page.getByRole('button',{name:'继续创建生产批次'});
  await expect(resume).toBeEnabled();
  expect(commands).toHaveLength(1);
  await resume.click();
  await expect(page.getByText(/已创建原料与电芯生产批次/)).toBeVisible();
  expect(commands).toEqual(['/api/bff/commands/material-lots','/api/bff/commands/batches']);
  expect(errors).toEqual([]);
});

test('档案提交校验 · 健康快照空值与零分开，切换目标不带上次填写值', async ({page}) => {
  const errors = await installMockBackend(page,'lab-inspector');
  const sent: {requestId:string;expectedActor:string}[] = [];
  await page.route('**/api/bff/imports/health', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({json:{stored:true,ledgerAnchored:false,requestId:sent[0].requestId}});
  });
  await page.goto('/identity?code='+PACK_ONE.code);
  await page.getByRole('button',{name:'导入健康快照'}).click();
  const inputs = page.locator('form').filter({hasText:'签名导入模拟 BMS 快照'}).locator('input');
  const submit = page.getByRole('button',{name:'写入已签名健康快照'});
  for (const [soh,cycles] of [['','10'],['9500',''],['9500.1','1'],['10001','10'],['0','-1'],['10','2147483648']]) {
    await inputs.nth(0).fill(soh);
    await inputs.nth(1).fill(cycles);
    await expect(submit).toBeDisabled();
  }
  await inputs.nth(0).fill('0');
  await inputs.nth(1).fill('0');
  await submit.click();
  await expect(page.getByRole('status').filter({hasText:/已签名导入 BMS/})).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({expectedActor:'lab-inspector',sohBasisPoints:0,cycleCount:0, assetId:PACK_ONE.id});
  expect(sent[0].requestId).toBeTruthy();
  await page.getByRole('button',{name:'导入健康快照'}).click();
  await inputs.nth(0).fill('8027');
  await page.getByRole('button',{name:/pack-beta/}).first().click();
  await page.getByRole('button',{name:'导入健康快照'}).click();
  await expect(inputs.nth(0)).not.toHaveValue('8027');
  expect(errors).toEqual([]);
});

test('档案提交校验 · 更正必须符合时间顺序，拒绝保留草稿，已提交待核验不能重复发送', async ({page}) => {
  const errors = await installMockBackend(page, 'pack-operator');
  const sent: Array<{requestId:string;expectedActor:string;data:{id:string;assetId:string;assetVersion:number;field:string}}> = [];
  await page.route('**/api/bff/commands/lifecycle-corrections', route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    return route.fulfill({json:{requestId:body.requestId,completed:false,...(sent.length === 1
        ? {stage:'rejected', errorCode:'VERSION_CONFLICT'} : {stage:'submitted'})}});
  });
  await page.setViewportSize({width:390, height:844});
  await page.goto('/identity?code='+PACK_ONE.code);
  await page.locator('#id-records').getByRole('button',{name:/日期更正/}).click();
  await page.getByLabel('更正字段').selectOption('firstUseAt');
  const time = page.getByLabel('拟更正日期');
  const reason = page.getByLabel('更正原因');
  const submit = page.getByRole('button',{name:'发起日期更正申请'});
  await reason.fill('更正登记时间');
  await page.getByLabel(/业务凭证引用/).fill('work-1');
  for (const invalid of ['2024-02-30T00:00:00Z','2024-01-27T00:00:00Z',PACK_ONE.firstUseAt]) {
    await time.fill(invalid);
    await expect(submit).toBeDisabled();
  }
  await time.fill('2024-03-10T00:00:00Z');
  await submit.click();
  await expect(page.getByRole('alert').filter({hasText:'VERSION_CONFLICT'})).toBeVisible();
  await expect(reason).toHaveValue('更正登记时间');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('alert').filter({hasText:'未收到'})).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(sent).toHaveLength(2);
  expect(sent[1].requestId).not.toBe(sent[0].requestId);
  expect(sent[1]).toMatchObject({expectedActor:'pack-operator',data:{assetId:PACK_ONE.id,assetVersion:PACK_ONE.version,field:'firstUseAt'}});
  const pending=sent[1];
  await page.route('**/api/bff/transactions/'+pending.requestId, r=>r.fulfill({json:{
    requestId:pending.requestId,completed:true,stage:'ledger-verified',txId:'test-correction',
  }}));
  await page.route('**/api/bff/battery?*',r=>r.fulfill({status:503,json:{}}),{times:1});
  await page.getByRole('button',{name:'按单号核对回执'}).click();
  const reload=page.getByRole('button',{name:'重新读取日期更正'});
  await expect(reload).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{
    registered:true,codeValid:true,rawCode:PACK_ONE.code,battery:PACK_ONE,history:[],inspections:[],edges:[],
    corrections:[{id:pending.data.id,field:'firstUseAt',state:'PENDING'}],
  }}));
  await reload.click();
  await expect(page.getByText(new RegExp(pending.data.id+' · firstUseAt'))).toBeVisible();
  await expect(reload).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});

test('档案提交校验 · 快照已入库但回读失败时只重读，不重复导入', async ({page}) => {
  const errors = await installMockBackend(page,'lab-inspector');
  let sends = 0;
  await page.route('**/api/bff/imports/health', route => {
    sends++;
    return route.fulfill({json:{stored:true, ledgerAnchored:false,requestId:route.request().postDataJSON().requestId}});
  });
  await page.goto('/identity?code='+PACK_ONE.code);
  await page.getByRole('button',{name:'导入健康快照'}).click();
  await page.getByLabel(/SOH 基点/).fill('10000');
  await page.getByLabel(/循环次数 \(cycleCount\)/).fill('2147483647');
  await page.route('**/api/bff/battery?*',route => route.fulfill({status:503,json:{}}),{times:1});
  await page.getByRole('button',{name:'写入已签名健康快照'}).click();
  const retry = page.getByRole('button',{name:'重新读取档案'});
  await expect(retry).toBeVisible();
  await expect(page.getByText(/快照已入库，未上链/)).toBeVisible();
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole('button',{name:'导入健康快照'})).toBeEnabled();
  expect(sends).toBe(1);
  expect(errors).toEqual([]);
});

test('档案提交校验 · 批次回执顺序与建档成功后按新码同步', async ({page}) => {
  const errors = await installMockBackend(page,'cell-manufacturer');
  const posts: Array<{expectedActor:string;requestId:string;data:{id:string;code?:string;batchId?:string}}> = [];
  const steps: string[] = [];
  await page.route('**/api/bff/commands/*', route => {
    const body = route.request().postDataJSON();
    const step = new URL(route.request().url()).pathname.split('/').pop()!;
    steps.push(step);
    posts.push(body);
    return route.fulfill({json:{requestId:body.requestId,stage:'ledger-verified',completed:true}});
  });
  await page.goto('/identity?code='+CELL_BOUND.code);
  await page.getByRole('button',{name:/新建批次 \/ 24 位码建档/}).click();
  await page.locator('#reg-batch-id').fill('batch-22');
  await page.getByRole('button',{name:'提交并创建生产批次'}).click();
  await expect(page.getByText(/已创建原料与电芯生产批次/)).toBeVisible();
  const code = await page.locator('#reg-code').inputValue();
  await page.route('**/api/bff/assets',route => route.fulfill({json:{assets:[{...CELL_BOUND,id:'cell-new',code}]}}));
  await page.route('**/api/bff/battery?*',route => route.fulfill({json:{rawCode:code,registered:true,codeValid:true,
    battery:{...CELL_BOUND,id:'cell-new',code},history:[],inspections:[],edges:[],corrections:[]}}));
  await page.locator('#reg-life').fill('1');
  await page.getByRole('button',{name:/写入 24 位标准/}).click();
  await expect(page.getByText(/24 位编码建档成功/)).toBeVisible();
  await page.getByRole('button',{name:'关闭抽屉'}).click();
  await expect(page).toHaveURL(new RegExp('code='+code));
  await expect(page.getByText(/新建资产已同步到台账/)).toBeVisible();
  expect(steps).toEqual(['material-lots','batches','assets']);
  expect(posts.every(p=>p.expectedActor==='cell-manufacturer' && p.requestId)).toBeTruthy();
  expect(new Set(posts.map(p=>p.requestId)).size).toBe(3);
  expect(posts[2].data).toMatchObject({code,designLifeMonths:1,batchId:'batch-22'});
  expect(errors).toEqual([]);
});

for (const scenario of ['仍待确认', '单号不符', '缺少单号'] as const) {
  test(`业务回执 · 放行提交${scenario}时保留请求号，读取失败不解锁`, async ({page}) => {
    const errors = await installMockBackend(page,'pack-release');
    let unavailable = false;
    const sent: Array<{requestId:string;expectedActor:string;packId:string}> = [];
    await page.route('**/api/bff/releases*',route=>unavailable
      ? route.fulfill({status:503,json:{}})
      : route.fulfill({json:{currentPolicy:{version:1,requiredOrgs:['PackOrgMSP'],highRiskOrgs:[]},
          releases:[],packs:[{...PACK_TWO,state:'ASSEMBLED',releaseBlockers:[]}]}}));
    await page.route('**/api/bff/release-request', route => {
      const body = route.request().postDataJSON();
      sent.push(body);
      return route.fulfill({json:scenario === '仍待确认'
        ? {requestId:body.requestId,stage:'submitted',completed:false}
        : {requestId:scenario === '单号不符' ? 'another-request' : undefined,
            stage:'ledger-verified',completed:true,txId:'another-tx',blockNumber:'728'}});
    });
    await page.goto('/approvals');
    await page.locator('.task-compose > summary').click();
    const submit = page.getByRole('button',{name:'签发凭证并提交申请'});
    await submit.click();
    await expect(submit).toBeDisabled();
    const notice = page.getByRole('alert').filter({hasText:'未收到'});
    await expect(notice).toBeVisible();
    expect(sent[0]).toMatchObject({expectedActor:'pack-release',packId:PACK_TWO.id});
    expect(sent[0].requestId).toBeTruthy();
    await expect(notice).toContainText(sent[0].requestId);
    if (scenario === '仍待确认') {
      await expect(notice).toContainText('状态:');
    } else {
      await expect(notice).not.toContainText(/状态:|区块:|交易:|another-request/);
    }
    unavailable = true;
    const read = page.waitForResponse(r=>r.url().endsWith('/api/bff/releases') && r.status()===503);
    await page.getByRole('button',{name:'刷新',exact:true}).click();
    await read;
    await expect(submit).toBeDisabled();
    await expect(notice).toContainText(sent[0].requestId);
    expect(sent).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test('业务回执 · 交接响应丢失后先核对，刷新只读列表不重发草稿', async ({page}) => {
  const errors = await installMockBackend(page,'pack-custodian');
  const sent: Array<{requestId:string;expectedActor:string;data:{id:string}}> = [];
  await page.route('**/api/bff/commands/*', route => {
    sent.push(route.request().postDataJSON());
    return route.abort();
  });
  await page.goto('/transfers');
  await page.locator('.task-compose > summary').click();
  await page.getByLabel('发出凭证 SHA-256').fill('a'.repeat(64));
  const submit = page.getByRole('button',{name:'创建交接单'});
  await submit.click();
  const notice = page.getByRole('alert').filter({hasText:'未收到'});
  await expect(notice).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(sent[0].requestId).toBe(sent[0].data.id);
  await expect(notice).toContainText(sent[0].requestId);
  await page.getByRole('button',{name:'刷新交接单'}).click();
  await expect(page.getByRole('button',{name:'我已核对结果'})).toBeEnabled();
  await expect(submit).toBeDisabled();
  await page.getByRole('button',{name:'我已核对结果'}).click();
  await expect(submit).toBeEnabled();
  expect(sent).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('档案事实 · 临时读取失败、未授权与无快照分开展示，字段凭证随重试更新', async ({page}) => {
  const errors = await installMockBackend(page,'pack-operator');
  let status = 503;
  await page.route('**/api/bff/battery?*', route => route.fulfill({json:{
    codeValid:true,rawCode:PACK_ONE.code,registered:true,battery:PACK_ONE,history:[],inspections:[],edges:[],corrections:[],
    health:status===200 ? {allowed:true,data:{sohPct:null,measuredAt:null,cycleCount:null}} : {allowed:false,status},
    evidenceReadErrors:{history:status===503 ? 503 : null},
  }}));
  await page.setViewportSize({width:390,height:844});
  await page.goto('/identity?code='+PACK_ONE.code);
  const summary = page.locator('#id-summary');
  const retry = summary.getByRole('button',{name:'重试健康数据'});
  await expect(summary.getByText('读取失败',{exact:true})).toBeVisible();
  await expect(summary.getByText('需授权')).toHaveCount(0);
  await page.getByRole('button',{name:'生产日期',exact:true}).click();
  await expect(page.locator('#proof-manufacturedAt')).toContainText('暂时无法读取历史凭证');
  await expect(page.locator('#proof-manufacturedAt summary')).toBeFocused();
  await expect(page.locator('#proof-manufacturedAt summary')).toBeInViewport({ratio:1});
  await expect(page.locator('#proof-code summary')).toContainText(PACK_ONE.code);
  await expect(page.locator('#proof-firstUseAt summary')).toContainText('2024/03/01 08:00:00');
  await expect(page.locator('#proof-serviceAge summary')).toContainText('2 年 8 个月 18 天');
  await page.getByRole('button',{name:'SOH 健康度（授权读取）'}).click();
  await expect(page.locator('#proof-sohPct')).toContainText('健康证据暂时无法读取');
  await expect(page.locator('#proof-sohPct summary')).toContainText('读取失败');
  await expect(page.locator('#proof-sohPct summary')).toBeFocused();
  await expect(page.locator('#proof-sohPct summary')).toBeInViewport({ratio:1});
  const draft = page.getByLabel('电池编码',{exact:true});
  await draft.fill('DRAFT');
  status = 200;
  await retry.click();
  await expect(summary.getByText('暂无快照',{exact:true})).toBeVisible();
  await expect(draft).toHaveValue('DRAFT');
  await expect(page.locator('#proof-sohPct')).toContainText('暂无签名健康快照');
  await expect(page.locator('#proof-sohPct summary')).toContainText('未记录');
  status = 403;
  await page.reload();
  await expect(summary.getByText('需授权',{exact:true})).toHaveCount(0);
  await expect(page.locator('#proof-sohPct, #proof-plannedScrapAt')).toHaveCount(0);
  await expect(page.locator('button[aria-controls="proof-sohPct"]')).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('档案事实 · 退役不推断首用，梯次利用和缺少结论的终态不当作报废', async ({page}) => {
  const errors = await installMockBackend(page,'recycle-recycler');
  let outcome: 'echelon'|'unknown'|'scrap' = 'echelon';
  await page.route('**/api/bff/battery?*', route => route.fulfill({json:{
    codeValid:true,rawCode:PACK_TWO.code,registered:true,history:[],inspections:[],edges:[],corrections:[],
    battery:{...PACK_TWO,state:'PROCESSED',statusLabel:'已处理',holderMSP:'RecycleOrgMSP',
      retiredAt:'2024-02-01T00:00:00Z',scrapped:outcome==='scrap',
      scrappedAt:outcome==='scrap'?'2024-02-16T00:00:00Z':null,
      echelonCode:outcome==='echelon'?PACK_TWO.code+'T01':undefined},
  }}));
  await page.goto('/identity?code='+PACK_TWO.code);
  const summary = page.locator('#id-summary');
  const timeline = page.locator('#id-lifecycle');
  await expect(timeline.locator('[aria-current="step"]')).toContainText('梯次利用');
  await expect(summary.getByLabel('装车，未记录')).toBeVisible();
  await expect(summary.getByLabel('首用，未记录')).toBeVisible();
  await expect(summary.getByLabel('梯次利用，已记录')).toBeVisible();
  await expect(timeline).not.toContainText('待回收交接');
  outcome = 'unknown';
  await page.reload();
  await expect(timeline).toContainText('处理结果待核验');
  await expect(page.getByRole('button',{name:/已处于报废终态/})).toHaveCount(0);
  await expect(summary.getByLabel('报废，未记录')).toBeVisible();
  outcome = 'scrap';
  await page.reload();
  await expect(timeline.locator('[aria-current="step"]')).toContainText('报废确认');
  await expect(summary.getByLabel('报废，已记录')).toBeVisible();
  await expect(page.getByRole('button',{name:/已处于报废终态/})).toHaveCount(0);
  await expect(page.locator('#lifecycle-event-select')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('报告上传回执不能代表签发完成，原单核对后等到版本更新', async ({page})=>{
  const errors=await installMockBackend(page,'lab-inspector');
  const sent:string[]=[];
  let current=0, queries=0;
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets:[{...PACK_ONE,inspectionVersion:current}]}}));
  await page.route('**/api/bff/inspections',r=>{
    if (r.request().method()==='GET') return r.fulfill({json:{measurements:[],reports:[],inspections:[],riskReady:false}});
    const body=r.request().postDataJSON();
    expect(body).toMatchObject({expectedActor:'lab-inspector',expectedVersion:0,assetId:PACK_ONE.id});
    sent.push(body.requestId);
    return r.fulfill({json:{reportUpload:{stored:true,requestId:'up-other'},command:{requestId:body.requestId,stage:'committed',completed:true}}});
  });
  await page.route('**/api/bff/transactions/*',r=>{
    queries++;
    expect(r.request().method()).toBe('GET');
    expect(new URL(r.request().url()).pathname.split('/').at(-1)).toBe(sent[0]);
    return r.fulfill({json:{requestId:sent[0],stage:'ledger-verified',completed:true,txId:'test-sign'}});
  });
  await page.goto('/inspections');
  const submit=page.getByRole('button',{name:'加密存储并上链签发报告'});
  await submit.click();
  const notice=page.getByRole('alert').filter({hasText:'未收到确定回执'});
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText(/已上传|上链确认|加密报告已保存/);
  expect(sent[0]).toMatch(/^cmd-ui-ins-/);
  await expect(notice).toContainText(sent[0]);
  await expect(submit).toBeDisabled();
  await notice.getByRole('button',{name:'按单号核对回执'}).click();
  await expect(page.getByText(/列表尚未同步/)).toBeVisible();
  await expect(submit).toBeDisabled();
  current=1;
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await expect(submit).toBeEnabled();
  expect(queries).toBe(1);
  expect(sent).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('质检保存后回执中断，刷新只核对原单，签发状态未定时不显示成功', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  let id = '', posts = 0, reads = 0;
  await page.route('**/api/bff/assets', r => r.fulfill({json:{assets:[{...PACK_ONE,inspectionVersion:0}]}}));
  await page.route('**/api/bff/inspections', r => {
    if (r.request().method() === 'GET') return r.fulfill({json:{measurements:[],reports:[],inspections:[],riskReady:false}});
    id = r.request().postDataJSON().requestId;
    posts++;
    return r.fulfill({status:409,json:{stage:'report-upload-rejected',error:{code:'IDEMPOTENCY_CONFLICT'}}});
  });
  await page.route('**/api/bff/transactions/*', r => {
    const url = new URL(r.request().url());
    expect(r.request().method()).toBe('GET');
    expect(url.pathname.split('/').at(-1)).toBe(id);
    expect(url.search).toBe('?include=report');
    reads++;
    return r.fulfill({json:{requestId:reads === 1 ? 'other' : id, completed:false, reportStored:true,
      stage:reads === 3 ? 'submitted' : undefined}});
  });
  await page.goto('/inspections');
  const submit = page.getByRole('button',{name:'加密存储并上链签发报告'});
  await submit.click();
  await expect(page.getByRole('alert').filter({hasText:'该单号正在处理或已有记录'})).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.reload();
  const notice = page.getByRole('alert').filter({hasText:id});
  const check = notice.getByRole('button',{name:'按单号核对回执'});
  await check.click();
  await expect(notice).toContainText('尚未查到确定回执');
  await expect(notice).not.toContainText('加密报告已保存');
  await check.click();
  await expect(notice).toContainText('加密报告已保存。尚未确认签发结果');
  const close = notice.getByRole('button',{name:'我已核对结果'});
  await expect(close).toBeEnabled();
  await check.click();
  await expect(notice).toContainText('已提交排序');
  await expect(close).toHaveCount(0);
  await page.reload();
  await check.click();
  await expect(notice).toContainText('加密报告已保存');
  await expect(close).toHaveCount(0);
  await expect(page.getByText('原交易已通过账本核验。')).toHaveCount(0);
  expect({posts,reads}).toEqual({posts:1,reads:4});
  expect(errors).toEqual([]);
});

test('同单报告已保存但质检被拒绝时同时说明两步结果', async ({page}) => {
  const errors = await installMockBackend(page, 'lab-inspector');
  let posts = 0;
  await page.route('**/api/bff/assets', r => r.fulfill({json:{assets:[{...PACK_ONE,inspectionVersion:0}]}}));
  await page.route('**/api/bff/inspections', r => {
    if (r.request().method() === 'GET') return r.fulfill({json:{measurements:[],reports:[],inspections:[],riskReady:false}});
    const { requestId } = r.request().postDataJSON();
    posts++;
    return r.fulfill({status:201,json:{reportUpload:{stored:true,requestId:'up-' + requestId.slice(4)},
      command:{requestId,completed:false,stage:'rejected'}}});
  });
  await page.goto('/inspections');
  await page.getByRole('button',{name:'加密存储并上链签发报告'}).click();
  await expect(page.getByRole('alert').filter({hasText:'加密报告已保存。'})).toContainText('本次质检结论未生效');
  await expect(page.getByRole('button',{name:'按单号核对回执'})).toHaveCount(0);
  expect(posts).toBe(1);
  expect(errors).toEqual([]);
});

test('交接回查已核验后只重读索引，失败重试仍须匹配这笔交易',async({page})=>{
  const errors=await installMockBackend(page,'pack-custodian');
  let id='', posts=0, reads=0, mode='empty';
  await page.route('**/api/bff/commands/transfer-drafts',r=>{
    id=r.request().postDataJSON().requestId;
    posts++;
    return r.abort();
  });
  await page.route('**/api/bff/transactions/*',r=>{
    expect(new URL(r.request().url()).pathname.split('/').at(-1)).toBe(id);
    return r.fulfill({json:{requestId:id,stage:'ledger-verified',completed:true,txId:'draft-tx'}});
  });
  await page.route('**/api/bff/transfers',r=>{
    if(mode==='failed')return r.fulfill({status:503,json:{}});
    const createdTx=++reads===1?'older-tx':'draft-tx';
    const transfer={id,createdTx,txId:createdTx,packId:PACK_ONE.id,fromMSP:'PackOrgMSP',toMSP:'CellOrgMSP',
      state:'CREATED',assetVersion:PACK_ONE.version,expiresAt:'2099-01-01T00:00:00Z',receiptHash:'a'.repeat(64),pack:PACK_ONE};
    return r.fulfill({json:{packs:[PACK_ONE],transfers:mode==='empty'?[]:[transfer]}});
  });
  await page.goto('/transfers');
  await page.locator('.task-compose > summary').click();
  await page.getByLabel('发出凭证 SHA-256').fill('a'.repeat(64));
  await page.getByRole('button',{name:'创建交接单'}).click();
  mode='failed';
  await page.getByRole('button',{name:'按单号核对回执'}).click();
  await expect(page.getByText(/暂未读到最新交接记录/)).toBeVisible();
  reads=0;mode='current';
  await page.getByRole('button',{name:'刷新交接单'}).click();
  await expect(page.getByRole('button',{name:'发出交接单'})).toBeEnabled();
  expect(reads).toBe(2);
  expect(posts).toBe(1);
  expect(errors).toEqual([]);
});

test('生命周期已核验而档案回读失败时保留原档案，仅重读一次',async({page})=>{
  const errors=await installMockBackend(page,'pack-operator');
  let posts=0,reads=0;
  await page.route('**/api/bff/commands/retirements',r=>{
    posts++;
    return r.fulfill({json:{requestId:r.request().postDataJSON().requestId,completed:true,stage:'ledger-verified',txId:'test-retired'}});
  });
  await page.goto('/identity?code='+PACK_ONE.code);
  const select=page.locator('#lifecycle-event-select');
  await expect(select).toHaveValue('retirements');
  await page.route('**/api/bff/battery?*',r=>++reads===1 ? r.fulfill({status:503,json:{}}) :
    r.fulfill({json:{registered:true,codeValid:true,rawCode:PACK_ONE.code,history:[],inspections:[],edges:[],corrections:[],
      battery:{...PACK_ONE,version:PACK_ONE.version+1,state:'RETIRED',statusLabel:'已退役',retiredAt:'2025-01-01T00:00:00Z'}}}));
  const send=select.locator('xpath=ancestor::form').locator('button[type=submit]');
  await send.click();
  const reload=page.getByRole('button',{name:'重新读取生命周期记录'});
  await expect(reload).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(page.locator('#id-summary')).toContainText(PACK_ONE.id);
  await reload.click();
  await expect(reload).toHaveCount(0);
  expect(posts).toBe(1);
  expect(reads).toBe(2);
  expect(errors).toEqual([]);
});

test('取消切包后能重读原档案，展开的厂商来源跟随新证据', async ({page}) => {
  const errors = await installMockBackend(page,'pack-operator');
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/bff/battery?*', async route => {
    if (route.request().url().endsWith(PACK_TWO.code)) {
      await held;
      return route.abort().catch(() => {});
    }
    const first = ++reads === 1;
    const battery = {...PACK_ONE, makerSource:{simulation:true, sourceHash:first ? 'before-read' : 'after-read'}};
    return route.fulfill({json:{codeValid:true, registered:true, rawCode:battery.code, battery,
      history:[], edges:[], inspections:[], corrections:[], evidenceReadErrors:{history:first ? 503 : null}}});
  });
  await page.goto('/identity?code=' + PACK_ONE.code);
  await page.getByRole('button',{name:'生产厂商',exact:true}).click();
  await expect(page.getByText(/sourceHash=before-read/)).toBeVisible();
  const pack = page.locator('#lifecycle-target-pack');
  try {
    const started = page.waitForRequest('**/api/bff/battery?code=' + PACK_TWO.code);
    await pack.selectOption(PACK_TWO.id);
    await started;
    await pack.selectOption(PACK_ONE.id);
  } finally { release(); }
  await page.getByRole('button',{name:'重试读取证据'}).click();
  await expect(page.getByText(/sourceHash=after-read/)).toBeVisible();
  await expect(page.getByText(/sourceHash=before-read/)).toHaveCount(0);
  await expect(page).toHaveURL('/identity?code=' + PACK_ONE.code);
  expect(reads).toBe(2);
  expect(errors).toEqual([]);
});

test('刷新移除质检对象时保留量测草稿，签发、复检和导入都要重选', async ({page}) => {
  const errors = await installMockBackend(page,'lab-inspector');
  const a = {...CELL_BOUND, id:'cell-first', batchId:'b1', inspectionVersion:0};
  const b = {...a, id:'cell-second', batchId:'b2'};
  let assets = [a,b];
  await page.route('**/api/bff/assets',r=>r.fulfill({json:{assets}}));
  await page.route('**/api/bff/inspections',r=>r.fulfill({json:{measurements:[],reports:[],inspections:[],riskReady:false}}));
  await page.route('**/api/bff/inspections?subject=*',r=>r.fulfill({json:{
    state:{inspectionVersion:1,quality:'QC_PASSED'}, reports:[], proposal:null,
  }}));
  await page.goto('/inspections');
  const sign = page.getByLabel('选择电池资产',{exact:true});
  const review = page.locator('.quality-review');
  await sign.selectOption(b.id);
  await review.getByLabel('质检对象').selectOption(b.id);
  await review.getByLabel('检测说明或复检理由').fill('仅限第二颗电芯');
  await page.getByRole('button',{name:/签名 CSV 导入/}).click();
  const csv = page.locator('#csv-cell');
  const send = page.getByRole('button',{name:'签名导入 CSV 量测并 AI 筛查'});
  await csv.selectOption(b.id);
  await page.locator('#csv-temperature').fill('27.3');
  await expect(send).toBeEnabled();
  assets = [a];
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await expect(csv).toHaveValue('');
  await expect(send).toBeDisabled();
  await expect(page.locator('#csv-temperature')).toHaveValue('27.3');
  await expect(review.getByText(/所选批次或资产已不在/)).toBeVisible();
  await expect(review.getByRole('button',{name:'签发检测报告'})).toHaveCount(0);
  await csv.selectOption(a.id);
  await expect(send).toBeEnabled();
  await page.getByRole('button',{name:'签发版本化检测报告',exact:true}).click();
  await expect(sign).toHaveValue('');
  const issue = page.getByRole('button',{name:'加密存储并上链签发报告'});
  await expect(issue).toBeDisabled();
  await sign.selectOption(a.id);
  await expect(issue).toBeEnabled();
  await review.getByLabel('质检对象').selectOption(a.id);
  await expect(review.getByLabel('检测说明或复检理由')).toHaveValue('');
  expect(errors).toEqual([]);
});

test('交接摘要晚于手动编辑完成时，不能改写当前电池包的凭证', async ({page}) => {
  const errors = await installMockBackend(page,'pack-custodian');
  await page.goto('/transfers');
  await page.locator('.task-compose > summary').click();
  const hash = page.getByLabel('发出凭证 SHA-256');
  const gate = await page.evaluateHandle(() => {
    let release!: () => void;
    let started!: () => void;
    const hold = new Promise<void>(resolve => {release = resolve;});
    const ready = new Promise<void>(resolve => {started = resolve;});
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (algorithm, data) => {
      const result = await digest(algorithm, data);
      started();
      await hold;
      return result;
    };
    return {ready, release};
  });
  await page.getByRole('button',{name:'系统自动生成'}).click();
  await gate.evaluate(job => job.ready);
  await page.locator('#transfer-pack-select').selectOption(PACK_TWO.id);
  await hash.fill('b'.repeat(64));
  await gate.evaluate(job => {
    job.release();
    return new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(hash).toHaveValue('b'.repeat(64));
  await expect(page.getByRole('button',{name:'创建交接单'})).toBeEnabled();
  expect(errors).toEqual([]);
});

test('普通签发与整批质检遵守同一复检和终态限制，其他合法结论仍可选', async ({page}) => {
  const errors = await installMockBackend(page,'lab-inspector');
  const rejected = {...PACK_ONE, quality:'QC_REJECTED'};
  const processed = {...PACK_TWO, state:'PROCESSED'};
  const assets = [rejected, processed];
  await page.route('**/api/bff/assets', r=>r.fulfill({json:{assets}}));
  await page.route('**/api/bff/inspections', r=>r.fulfill({json:{measurements:[],reports:[],inspections:[]}}));
  await page.route('**/api/bff/inspections?subject=*', r=>{
    const id = new URL(r.request().url()).searchParams.get('subject');
    const state = assets.find(a=>a.id===id) ?? {inspectionVersion:1,quality:'REVIEW_REQUIRED'};
    return r.fulfill({json:{state, reports:[], proposal:null}});
  });
  await page.goto('/inspections');
  const sign = page.getByRole('button',{name:'加密存储并上链签发报告'});
  await expect(sign).toBeDisabled();
  await page.locator('#inspect-result').selectOption('QC_REJECTED');
  await expect(sign).toBeEnabled();
  const form = page.locator('.quality-review');
  const target = form.getByLabel('质检对象');
  const result = form.getByRole('combobox',{name:'检测结论'});
  const issue = form.getByRole('button',{name:'签发检测报告'});
  for (const id of [rejected.id,'batch:batch-1']) {
    await target.selectOption(id);
    await form.getByLabel('检测说明或复检理由').fill('核对已有结论');
    await expect(result.locator('option[value="QC_PASSED"]')).toHaveCount(0);
    await expect(form.getByText(/恢复合格/)).toBeVisible();
    await result.selectOption('REVIEW_REQUIRED');
    await expect(issue).toBeEnabled();
  }
  await target.selectOption(processed.id);
  await expect(form.getByText(/当前 v1/)).toBeVisible();
  await expect(issue).toHaveCount(0);
  await expect(result).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('迟到的复检提议不能签发新版本，重新读取后保留说明', async ({page}) => {
  const errors = await installMockBackend(page,'lab-inspector');
  let reads = 0;
  await page.route('**/api/bff/inspections', r=>r.fulfill({json:{measurements:[],reports:[],inspections:[]}}));
  await page.route('**/api/bff/inspections?subject=*', r=>r.fulfill({json:{
    state:{inspectionVersion:2,quality:'QC_REJECTED'}, reports:[],
    proposal:{version:++reads, proposedTx:'fixture-proposal', proposer:'reviewer'},
  }}));
  await page.goto('/inspections');
  const form = page.locator('.quality-review');
  await form.getByLabel('质检对象').selectOption('batch:batch-1');
  const note = form.getByLabel('检测说明或复检理由');
  await note.fill('复测已完成');
  const submit = form.getByRole('button',{name:'独立签发复检'});
  const result = form.getByRole('combobox',{name:'检测结论'});
  await expect(result).toHaveValue('');
  await expect(result.locator('option[value="QC_PASSED"]')).toHaveCount(0);
  await result.selectOption('REVIEW_REQUIRED');
  await expect(submit).toBeDisabled();
  await form.getByRole('button',{name:'重试读取报告'}).click();
  await expect(result).toHaveValue('REVIEW_REQUIRED');
  await expect(submit).toBeEnabled();
  await expect(note).toHaveValue('复测已完成');
  expect(reads).toBe(2);
  expect(errors).toEqual([]);
});

test('策略换版后旧申请保留签章，不再计入待会签，也不能最终放行', async ({page}) => {
  const errors = await installMockBackend(page,'pack-release');
  const expiresAt = '2099-01-01T00:00:00Z';
  const currentPolicy = {version:2,requiredOrgs:['PackOrgMSP'],highRiskOrgs:[],maxRiskSeconds:300,releaseSeconds:600};
  const releases = [1,2].map(policyVersion=>({
    id:'release-'+policyVersion, packId:PACK_ONE.id, state:'PENDING', policyVersion, expiresAt,
    requiredOrgs:currentPolicy.requiredOrgs, approvals:[{msp:'PackOrgMSP',at:PACK_ONE.updatedAt}],
    risk:{level:'LOW',expiresAt},
  }));
  await page.route('**/api/bff/releases',r=>r.fulfill({json:{currentPolicy,releases,
    packs:[{...PACK_ONE,state:'ASSEMBLED',releaseBlockers:['已有有效审批申请']}]}}));
  await page.goto('/approvals');
  const old = page.locator('[data-row-key="release-1"]');
  await expect(old).toContainText('策略已变更');
  await expect(old.getByRole('button',{name:'执行最终放行'})).toHaveCount(0);
  await expect(old.locator('summary')).toContainText('会签记录（1/1）');
  await expect(page.getByRole('button',{name:'执行最终放行'})).toBeEnabled();
  await page.getByRole('button',{name:'待审批',exact:true}).click();
  await expect(old).toHaveCount(0);
  await expect(page.locator('[data-row-key="release-2"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('组件质检异常不能装车或首用，退役须由用户主动选择', async ({page}) => {
  const errors = await installMockBackend(page,'pack-operator');
  for (const state of ['RELEASED','INSTALLED']) {
    const battery = {...PACK_TWO, state, installedAt:state==='INSTALLED'?PACK_ONE.installedAt:null,
      componentQualityAlerts:[{assetId:CELL_BOUND.id,quality:'QC_REJECTED',inspectionVersion:2}]};
    await page.route('**/api/bff/battery?*',r=>r.fulfill({json:{
      codeValid:true,registered:true,rawCode:battery.code,battery,history:[],edges:[],inspections:[],corrections:[],
    }}));
    await page.goto('/identity?code='+battery.code);
    const event = page.locator('#lifecycle-event-select');
    const submit = event.locator('xpath=ancestor::form').locator('button[type=submit]');
    await expect(event).toHaveValue(state==='RELEASED'?'installations':'first-use');
    await expect(submit).toBeDisabled();
    await expect(page.getByText(/存在未通过最新质检的组件/)).toBeVisible();
    await event.selectOption('retirements');
    await expect(submit).toBeEnabled();
  }
  expect(errors).toEqual([]);
});

test('交接锁定版本失效时保留取消入口，不能继续变更持有方', async ({page}) => {
  const errors = await installMockBackend(page,'pack-custodian');
  const transfers = [true,false].map(stale=>{
    const id = stale ? 'moved' : 'current';
    return {id,packId:id,fromMSP:'CellOrgMSP',toMSP:'PackOrgMSP',state:'ACCEPTED',
      expiresAt:'2099-01-01T00:00:00Z',assetVersion:PACK_ONE.version,receiptHash:'b'.repeat(64),
      acceptedTx:'accepted',txId:'tx-accept',blockNumber:'3',receiverId:'receiver',pack:{...PACK_ONE,id,holderMSP:'CellOrgMSP',version:PACK_ONE.version+Number(stale)}};
  });
  await page.route('**/api/bff/transfers',r=>r.fulfill({json:{packs:[],transfers}}));
  await page.goto('/transfers');
  const moved=page.locator('[data-row-key="moved"]');
  await expect(moved).toContainText('版本或持有方已变化');
  await expect(moved.getByRole('button',{name:'提交持有权变更'})).toHaveCount(0);
  await expect(moved.getByRole('button',{name:'取消交接'})).toBeEnabled();
  await expect(page.getByRole('button',{name:'提交持有权变更'})).toBeEnabled();
  expect(errors).toEqual([]);
});
