import { checkExcludedRoutes } from './route-scope.ts';
import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { startTransferWeb } from '../../../tests/fixtures/transfer_web.mjs';

test('分别发出、签收、提交，刷新读回持有方，旧接口也经过四阶段', async ({page}) => {
  test.setTimeout(90_000);
  const site = await startTransferWeb();
  const receipt = createHash('sha256').update('simulated physical receipt').digest('hex');
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    const select = async data => {
      const response = await page.request.post(site.url+'/api/bff/session',{data});
      expect(response.status()).toBe(200);
    };
    const actAs = async (name,transferId) => {
      await select({logout:true});
      if (name === 'cell-custodian') {
        await select({intent:'login',actorName:'cell-manufacturer'});
        await select({intent:'task',actorName:name,assetId:'fixture-pack',transferId});
      } else {
        await select({intent:'login',actorName:name});
      }
      await page.goto(site.url+'/transfers');
      await expect(page.locator('.workspace-role-select')).toHaveValue(name);
    };
    const read = async () => (await page.request.get(site.url+'/api/bff/transfers')).json();
    await actAs('pack-custodian');
    await page.getByText('创建企业交接单',{exact:true}).click();
    await expect(page.getByRole('button',{name:'创建交接单'})).toBeDisabled();
    await page.getByLabel('选择交接电池包').selectOption('fixture-pack');
    await page.getByLabel('目标接收机构').selectOption('CellOrgMSP');
    await page.getByLabel('发出凭证 SHA-256').fill(receipt);
    await page.getByRole('button',{name:'创建交接单'}).click();
    await expect(page.getByText('待发出 (CREATED)',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'发出交接单'}).click();
    await expect(page.getByText('待签收 (SENT)',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'签收凭证'})).toHaveCount(0);
    const transferId = (await read()).transfers[0].id;
    await actAs('cell-custodian',transferId);
    await page.getByLabel('所收凭证 SHA-256').fill('0'.repeat(64));
    await expect(page.getByText('凭证与转出方不一致，请核对后再签收。')).toBeVisible();
    await expect(page.getByRole('button',{name:'签收凭证'})).toBeDisabled();
    // Exercise the independent Go check on the memory ledger even though the UI now prevents this submission.
    const mismatch = await page.request.post(site.url+'/api/bff/commands/transfer-acceptances',{
      data:{requestId:'fixture-mismatch',data:{id:transferId, receiptHash:'0'.repeat(64)}},
    });
    expect(await mismatch.json()).toMatchObject({completed:false,errorCode:'FORBIDDEN'});
    await expect(page.getByText('待签收 (SENT)',{exact:true})).toBeVisible();
    await page.getByLabel('所收凭证 SHA-256').fill(receipt.toUpperCase());
    await page.getByRole('button',{name:'签收凭证'}).click();
    await expect(page.getByText('待提交 (ACCEPTED)',{exact:true})).toBeVisible();
    await page.reload();
    await expect(page.getByText('待提交 (ACCEPTED)',{exact:true})).toBeVisible();
    await expect(page.getByText('当前持有方 PackOrgMSP',{exact:true})).toBeVisible();
    let data = await read();
    expect(data.packs).toHaveLength(0);
    expect(data.transfers[0].pack).toMatchObject({holderMSP:'PackOrgMSP',version:7});
    await page.getByRole('button',{name:'提交持有权变更'}).click();
    await expect(page.getByText('已完成 (COMMITTED)',{exact:true})).toBeVisible();
    await page.reload();
    await expect(page.getByText('当前持有方 CellOrgMSP',{exact:true})).toBeVisible();
    data = await read();
    expect(data.packs[0]).toMatchObject({holderMSP:'CellOrgMSP',version:8});
    const row = data.transfers[0];
    expect(new Set([row.createdTx,row.sentTx,row.acceptedTx,row.committedTx]).size).toBe(4);
    await page.getByText('创建企业交接单',{exact:true}).click();
    await page.getByLabel('目标接收机构').selectOption('PackOrgMSP');
    await page.getByLabel('发出凭证 SHA-256').fill(receipt);
    await page.getByRole('button',{name:'创建交接单'}).click();
    await page.getByRole('button',{name:'取消交接',exact:true}).click();
    await expect(page.getByText('已取消 (CANCELLED)',{exact:true})).toBeVisible();
    // Pre-existing HTTP clients use two requests. The controller obtains four distinct receipts.
    const command = async (resource,requestId,data) => {
      const response=await page.request.post(site.url+'/api/bff/commands/'+resource,{data:{requestId,data}});
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
    const original = {id:'legacy-client',packId:'fixture-pack',toMSP:'PackOrgMSP',receiptHash:receipt,
      expiresAt:new Date(Date.now()+3600000).toISOString().replace(/\.\d{3}Z$/,'Z')};
    const sent=await command('transfers','legacy-send',original);
    expect(sent.completed).toBe(true);
    expect(await command('transfers','legacy-send',original)).toEqual(sent);
    await actAs('pack-custodian');
    const body = {id:original.id,receiptHash:receipt};
    const done=await command('transfer-confirmations','legacy-finish',body);
    expect(done.completed).toBe(true);
    expect(await command('transfer-confirmations','legacy-finish',body)).toEqual(done);
    data = await read();
    expect(data.packs[0]).toMatchObject({holderMSP:'PackOrgMSP',version:9});
    const legacy=data.transfers.find(t=>t.id===original.id);
    expect(legacy.state).toBe('COMMITTED');
    expect([legacy.createdTx,legacy.sentTx,legacy.acceptedTx,legacy.committedTx].every(Boolean)).toBe(true);
    expect(new Set([legacy.createdTx,legacy.sentTx,legacy.acceptedTx,legacy.committedTx]).size).toBe(4);
    expect(errors).toEqual([]);
  } finally {await site.close();}
});

test('检测机构从数字身份接收指定电池包，专项交接不开放其他岗位页面', async ({page}) => {
  test.setTimeout(90_000);
  const site = await startTransferWeb();
  const receipt = createHash('sha256').update('isolated lab handoff').digest('hex');
  const login = async actorName => {
    await page.goto('about:blank');
    await page.request.post(site.url + '/api/bff/session', {data:{logout:true}});
    const response = await page.request.post(site.url + '/api/bff/session', {data:{intent:'login', actorName}});
    expect(response.ok()).toBeTruthy();
    return (await response.json()).actor;
  };
  try {
    // This fixture only provides the transfer ledger. An empty asset index must not hide inbound work.
    await page.route('**/api/bff/assets', route => route.fulfill({json:{assets:[]}}));
    await login('pack-custodian');
    await page.goto(site.url + '/transfers');
    await page.getByText('创建企业交接单',{exact:true}).click();
    await page.getByLabel('选择交接电池包').selectOption('fixture-pack');
    await page.getByLabel('目标接收机构').selectOption('LabOrgMSP');
    await page.getByLabel('发出凭证 SHA-256').fill(receipt);
    await page.getByRole('button',{name:'创建交接单'}).click();
    await page.getByRole('button',{name:'发出交接单'}).click();
    await expect(page.getByText('待签收 (SENT)',{exact:true})).toBeVisible();

    expect((await login('lab-approver')).taskAccess).toBeUndefined();
    expect((await login('lab-inspector')).taskAccess).toEqual({custodian:'lab-custodian'});
    await page.setViewportSize({width:390,height:844});
    await page.goto(site.url + '/identity');
    const tasks = page.locator('details[aria-label="本企业专项办理"]');
    await tasks.locator('summary').click();
    await expect(tasks.locator('li')).toHaveCount(1);
    await expect(tasks.locator('li')).toContainText('fixture-pack');
    await expect(tasks.getByRole('button')).toHaveCount(1);
    await tasks.getByRole('button',{name:'办理签收'}).click();
    await expect(page.locator('.workspace-role-select')).toHaveValue('lab-custodian');
    await expect(page).toHaveURL(site.url + '/transfers');
    await page.reload();
    const current = await (await page.request.get(site.url + '/api/bff/session')).json();
    expect(current.actor).toMatchObject({name:'lab-custodian',taskAsset:'fixture-pack'});
    expect(current.actor.taskAccess).toBeUndefined();
    await checkExcludedRoutes(page,'lab-custodian',['/identity','/transfers']);
    const {transfers}=await (await page.request.get(site.url+'/api/bff/transfers')).json();
    const battery=transfers[0].pack;
    await page.route('**/api/bff/assets', r=>r.fulfill({json:{assets:[battery]}}));
    await page.route('**/api/bff/battery?*', r=>r.fulfill({json:{
      battery,rawCode:battery.code,registered:true,codeValid:true,history:[],inspections:[],edges:[],corrections:[],
    }}));
    await page.goto(site.url+'/identity');
    await expect(page.locator('#id-summary h2')).toHaveText('fixture-pack');
    await expect(page.locator('#id-ledger, .identity-examples, .identity-code-input')).toHaveCount(0);
    await expect(page.getByLabel('扫码时登记本站')).toHaveCount(0);
    await page.goto(site.url+'/transfers');
    await expect(page.locator('aside nav a[href]')).toHaveCount(2);
    await expect(page.locator('aside a[href="/trace"], aside a[href="/inspections"]')).toHaveCount(0);
    await expect(page.locator('#transfer-pack-select')).toHaveCount(0);
    await page.getByLabel('所收凭证 SHA-256').fill(receipt);
    await page.getByRole('button',{name:'签收凭证'}).click();
    await expect(page.getByText('待提交 (ACCEPTED)',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'提交持有权变更'}).click();
    await expect(page.getByText('当前持有方 LabOrgMSP',{exact:true})).toBeVisible();
    await page.route('**/api/bff/inspections', r=>r.fulfill({json:{measurements:[],reports:[],inspections:[]}}));
    await page.route('**/api/bff/batches', r=>r.fulfill({json:{batches:[]}}));
    await page.locator('.workspace-role-select').selectOption('lab-inspector');
    await expect(page).toHaveURL(site.url + '/inspections');
    await page.goto(site.url + '/identity');
    await tasks.locator('summary').click();
    await expect(tasks.getByRole('button',{name:'办理签收'})).toHaveCount(0);
    await expect(tasks.getByRole('button',{name:'办理交接'})).toHaveCount(1);
    await expect(tasks.getByRole('button',{name:/退役|日期更正/})).toHaveCount(0);
  } finally { await site.close(); }
});
