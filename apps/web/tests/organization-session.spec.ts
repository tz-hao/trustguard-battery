import { expect, request, test } from '@playwright/test';

const enterprises = [
  ['CellOrgMSP', 'cell-manufacturer', 'cell-approver'],
  ['PackOrgMSP', 'pack-assembler', 'pack-release'],
  ['LabOrgMSP', 'lab-inspector', 'lab-auditor'],
  ['RecycleOrgMSP', 'recycle-recycler', 'recycle-custodian'],
];

test('企业内切岗同步到打开的标签页，登出后可重新选企业', async ({ page, context, baseURL }) => {
  if (!baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)) {
    throw new Error('Organization-session checks require an isolated loopback service');
  }
  await page.goto('/login');
  await page.getByRole('button', { name: /电芯生产企业/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /电芯建档员/ }).click();
  const picker = page.getByLabel('切换服务端 mTLS 白名单身份');
  await expect(picker).toHaveValue('cell-manufacturer');
  await expect(picker.locator('option[value^="pack-"]')).toHaveCount(0);
  const home = await context.request.get('/');
  expect(new URL(home.url()).pathname).toBe('/identity');
  const second = await context.newPage();
  await second.goto('/identity');
  const otherPicker = second.getByLabel('切换服务端 mTLS 白名单身份');
  await expect(otherPicker).toHaveValue('cell-manufacturer');
  await picker.selectOption('cell-approver');
  await expect(page).toHaveURL(/\/approvals$/);
  await expect(second).toHaveURL(/\/approvals$/);
  await expect(otherPicker).toHaveValue('cell-approver');
  await expect(second.getByRole('link', {name:'联合审批中心'})).toHaveAttribute('aria-current', 'page');
  expect((await context.request.get('/identity')).status()).toBe(403);
  expect((await context.request.get('/api/bff/inspections')).status()).toBe(403);
  await page.mouse.move(820, 120);
  await expect(page.locator('aside.workspace-rail')).toHaveCSS('width','76px');
  const exit = page.getByRole('button', {name:'退出登录'});
  await expect.poll(() => exit.evaluate(button => {
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  })).toBe(true);
  await exit.click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(second).toHaveURL(/\/login$/);
  await expect(second.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await page.getByRole('button', { name: /电芯生产企业/ }).click();
  await page.getByRole('dialog').getByRole('button',{name:/PACK 装配企业/}).click();
  await page.getByRole('dialog').getByRole('button', { name: /放行员/ }).click();
  await expect(picker).toHaveValue('pack-release');
  await page.getByRole('button', { name: '退出登录' }).click();
});

for (const [msp, initial, next] of enterprises) {
  test(msp + ' binds the session to one organization and revokes rotated credentials', async ({ baseURL }) => {
    if (!baseURL || !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)) {
      throw new Error('Organization-session checks require an isolated loopback service');
    }
    const client = await request.newContext({ baseURL });
    const session = '/api/bff/session';
    const select = (actorName: string, intent: string) => client.post(session, { data: { actorName, intent } });
    const other = msp === 'CellOrgMSP' ? 'pack-release' : 'cell-manufacturer';
    try {
      expect((await client.get('/api/bff/assets')).status()).toBe(401);
      expect((await select(initial, 'switch')).status()).toBe(401);
      expect((await select(initial, 'login')).status()).toBe(200);
      const response = await (await client.get(session)).json();
      expect(response.identities.length).toBeGreaterThan(1);
      expect(response.identities.every((identity: { mspId: string }) => identity.mspId === msp)).toBe(true);
      // Clone only in RAM. Never persist or print the HTTP-only cookie.
      const previous = await request.newContext({ baseURL, storageState: await client.storageState() });
      try {
        expect((await select(next, 'switch')).status()).toBe(200);
        expect((await previous.get('/api/bff/assets')).status()).toBe(401);
        expect((await select(other, 'switch')).status()).toBe(403);
        expect((await select(other, 'login')).status()).toBe(403);
        expect((await (await client.get(session)).json()).actor.name).toBe(next);
        // The earlier tab can finish a logout concurrently with the role switch.
        expect((await previous.post(session, { data: { logout: true } })).status()).toBe(200);
        expect((await client.get('/api/bff/assets')).status()).toBe(401);
        expect((await client.post(session, { data: { logout: true } })).status()).toBe(200);
        expect((await select(other, 'login')).status()).toBe(200);
      } finally {
        await previous.dispose();
      }
    } finally {
      await client.post(session, { data: { logout: true } });
      await client.dispose();
    }
  });
}
