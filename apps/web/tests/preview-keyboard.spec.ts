import {testAdminPassword} from './admin-password';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test.beforeEach(async ({ baseURL }) => {
  expect(['localhost', '127.0.0.1']).toContain(new URL(baseURL!).hostname);
});

test('窄屏企业弹窗可用键盘打开、往返切换焦点并恢复到入口', async ({ page }) => {
  await page.goto('/login');
  const opener = page.getByRole('button', { name: /电芯生产企业/ });
  await expect(opener).toBeEnabled();
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-login-role]').first()).toBeFocused();
  await dialog.getByRole('button').last().focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button').last()).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('装配抽屉打开后限制焦点并在退出时恢复入口', async ({ page, context }) => {
  const session = await context.request.post('/api/bff/session', { data: { actorName: 'pack-assembler' } });
  expect(session.ok()).toBeTruthy();
  try {
    await page.goto('/trace');
    const opener = page.getByRole('button', { name: '装配清单' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: '装配清单' });
    const close = dialog.getByRole('button', { name: '关闭抽屉' });
    await expect(close).toBeFocused();
    await expect(dialog.getByRole('combobox').first()).toBeEnabled();
    await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
    await page.keyboard.press('Shift+Tab');
    await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBeTruthy();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
  } finally {
    await context.request.post('/api/bff/session', { data: { logout: true } });
  }
});

for (const [route, heading] of [
  ['/trace', '选择追溯对象'], ['/approvals', '审批任务'], ['/risk', '风险触发原因'],
]) {
  test(route + ' 窄屏可读且键盘可操作主要任务', async ({ page, context }) => {
    test.skip(route === '/risk' && !testAdminPassword(), '本地管理密码未配置');
    if(route==='/risk'){
      await context.request.post('/api/bff/management-session',{data:{intent:'login',organization:'CellOrgMSP',actorName:'cell-admin',password:testAdminPassword()}});
    }else await context.request.post('/api/bff/session',{data:{actorName:route==='/trace'?'pack-assembler':'pack-release'}});

    try {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 20000 });
      if (route === '/trace') {
        const forward = page.getByRole('button', { name: '电芯 → PACK', exact: true });
        await expect(page.getByLabel('选择电芯批次').locator('option').nth(1)).toBeAttached();
        await expect(forward).toBeEnabled();
        await forward.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByLabel('正向追溯电芯')).toBeVisible();
      } else if (route === '/approvals') {
        const filter = page.getByRole('button', { name: '待审批', exact: true });
        await filter.focus();
        await page.keyboard.press('Space');
        await expect(filter).toBeFocused();
        await expect(page.locator('.approval-record[data-status="COMPLETED"]')).toHaveCount(0);
      } else {
        const search = page.getByRole('searchbox', {name:'搜索记录'});
        await search.focus();
        await page.keyboard.type('unmatched-risk-query');
        await expect(page.getByText('当前筛选范围内没有异常记录。')).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(page.getByRole('button',{name:'清除筛选'})).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(search).toHaveValue('');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally {
      await context.request.post('/api/bff/session', { data: { logout: true } });
    }
  });
}
