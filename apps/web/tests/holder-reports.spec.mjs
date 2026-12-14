import { expect, test } from '@playwright/test';
import { BatteryController } from '../../../services/api/dist/controller.js';
import { FileService } from '../../../services/api/dist/files.js';
import { startTransferWeb } from '../../../tests/fixtures/transfer_web.mjs';

test('持有方登录后从实际档案接口获取标记，按需打开模拟正文并重新核对持有方',async ({page})=>{
  test.setTimeout(90_000);
  const asset={id:'fixture-pack',code:'DMAPB010000001E110000202',type:'PACK',makerCode:'DMA',makerMSP:'PackOrgMSP',
    holderMSP:'PackOrgMSP',simulation:true,quality:'QC_PASSED',inspectionVersion:1,state:'ASSEMBLED',statusLabel:'已装配',
    model:'sim-3000',chemistry:'LFP',manufacturedAt:'2024-01-01',designLifeMonths:96,version:1,children:[],
    updatedAt:'2025-01-01T00:00:00Z',txId:'test-registration',evidence:{txId:'test-registration',simulation:true}};
  const reference={id:'report-1',assetId:asset.id,at:asset.updatedAt,result:asset.quality,version:1,txId:'test-signed',
    signerMSP:'LabOrgMSP',reportHash:'a'.repeat(64),sourceHash:'b'.repeat(64)};
  let reads=0, metadata=0;
  const fabric={query:async (_identity,kind,id)=>{
    if (id!==asset.id) throw new Error('UNEXPECTED_ASSET');
    if (kind==='asset') return asset;
    if (kind==='inspections') return [reference];
    throw new Error('UNEXPECTED_READ');
  }};
  // Supply the FileService metadata dependencies only. No storage client, decryption key or key broker.
  const files=Object.assign(Object.create(FileService.prototype),{fabric,db:{pool:{
    async query(sql,[id,msp]) {
      if(!sql.includes('LEFT JOIN report_grants') || id!==asset.id || msp!==asset.holderMSP)throw new Error('WRONG_SCOPE');
      metadata++;
      return {rows:[{id:reference.id,asset_id:id,owner_msp:reference.signerMSP,version:1,
        plaintext_hash:reference.reportHash,source_hash:reference.sourceHash,expires_at:null}]};
    },
  }}});
  const controller=new BatteryController(fabric,undefined,undefined,files);
  const site=await startTransferWeb({readFixture:async (url,identity)=>{
    const path=url.pathname.replace('/api/v1/','');
    if(path==='overview/assets') return {data:{assets:[asset]}};
    if(path==='codes/'+asset.code)return {data:{code:asset.code}};
    if(path==='batteries/'+asset.code)return {data:asset};
    if(path==='assets/'+asset.id+'/inspections'){
      return {data:await controller.inspections({actor:{identity,workspace:'business'}},asset.id,url.searchParams.get('view'))};
    }
    if(path==='reports/'+reference.id+'/content'){
      reads++;
      if (identity.mspId!==asset.holderMSP) return {status:403,data:{code:'FORBIDDEN'}};
      return {data:{assetId:asset.id,version:1,result:reference.result,issuedAt:reference.at,issuedBy:'lab-inspector',
        note:'仅供测试的模拟内容'}};
    }
    if(path.endsWith('/health'))return {status:403,data:{}};
    return {data:[]};
  }});
  try {
    const session=await page.request.post(site.url+'/api/bff/session',{data:{intent:'login',actorName:'pack-manufacturer'}});
    expect(session.ok()).toBeTruthy();
    const load=async ()=>{
      const pending=page.waitForResponse(r=>r.url().includes('/api/bff/battery?'));
      await page.goto(site.url+'/identity?code='+asset.code);
      const dossier=await pending;
      expect(dossier.headers()['cache-control']).toContain('no-store');
      const data=await dossier.json();
      expect(JSON.stringify(data)).not.toContain('仅供测试的模拟内容');
      await page.getByRole('button',{name:/质检版本 \(/}).click();
      await expect(page.locator('#id-records')).toContainText(reference.id);
      return data.inspections[0];
    };
    const read=page.getByRole('button',{name:/解密读取第/});
    expect((await load()).reportAccess).toEqual({readable:true,expiresAt:null});
    expect(reads).toBe(0);
    const opened=page.waitForResponse(r=>r.url().endsWith('/reports/report-1/content'));
    await read.click();
    expect((await opened).headers()['cache-control']).toContain('no-store');
    const drawer=page.getByRole('dialog');
    await expect(drawer.getByText('仅供测试的模拟内容',{exact:true})).toBeVisible();
    await expect(drawer.getByText('质检合格',{exact:true})).toBeVisible();
    await expect(drawer.getByText('lab-inspector',{exact:true})).toBeVisible();
    await expect(drawer.locator('time')).toHaveText('2025/01/01 08:00:00');
    await expect(drawer.locator('pre')).not.toBeVisible();
    await drawer.getByText('查看报告原文').click();
    await expect(drawer.locator('pre')).toContainText('QC_PASSED');
    await page.keyboard.press('Escape');
    await expect(read).toBeFocused();
    asset.holderMSP='CellOrgMSP';
    await read.click();
    await expect(page.getByText('报告读取权限已变化')).toBeVisible();
    await expect(read).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await load()).toEqual(reference);
    await expect(read).toHaveCount(0);
    expect(metadata).toBe(1);
    expect(reads).toBe(2);
  } finally {await site.close();}
});
