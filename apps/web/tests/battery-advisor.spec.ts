import {expect,test} from '@playwright/test';

test.afterEach(async ({context})=>{
  await context.request.post('/api/bff/session',{data:{logout:true}});
});

test('电池档案展示质量证据且不再请求普通模型问答',async({page,baseURL})=>{
  if (!baseURL || !['127.0.0.1','localhost'].includes(new URL(baseURL).hostname)) throw new Error('Fixture test requires a loopback URL');
  const code='SMACB010000001E119876543';
  const session=await page.request.post('/api/bff/session',{data:{intent:'login',actorName:'lab-inspector'}});
  expect(session.ok()).toBeTruthy();
  const asset={id:'ai-fixture',code,type:'CELL',model:'demo',makerCode:'SMA',makerMSP:'CellOrgMSP',holderMSP:'CellOrgMSP',simulation:true,
    chemistry:'LFP',state:'REGISTERED',quality:'QC_REJECTED',children:[],inspectionVersion:1,version:2,txId:'fixture-tx',evidence:{source:'FABRIC_COMMITTED_STATE'}};
  const modelRequests: string[] = [];
  await page.route('**/api/bff/**',async route=>{
    const req=route.request(),u=new URL(req.url());
    const send=(json:unknown)=>route.fulfill({json});
    switch(u.pathname.split('/').pop()){
      case 'session':return route.continue();
      case 'assets':return send({assets:[asset]});
      case 'battery':return send({codeValid:true,registered:true,battery:asset,rawCode:code,history:[]});
      case 'ai': modelRequests.push(req.method()); return send({});
      case 'scans':return send([]);
      default:return send({});
    }
  });
  await page.goto('/identity?code='+code);
  await expect(page.getByText(asset.id, {exact:true}).first()).toBeVisible();
  await expect(page.locator('#battery-advisor')).toHaveCount(0);
  await expect(page.getByRole('link',{name:/问 AI|风险问答/})).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(asset.id, {exact:true}).first()).toBeVisible();
  expect(modelRequests).toEqual([]);
});
