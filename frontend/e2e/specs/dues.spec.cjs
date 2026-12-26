const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const due=(over)=>({paymentId:'60000000-0000-0000-0000-000000000001',billId:'70000000-0000-0000-0000-000000000001',billNumber:'TBL/000000041',customerId:'80000000-0000-0000-0000-000000000001',
 customerName:'Asha Verma',customerPhone:'+919800000001',dueMinor:50000,collectedMinor:0,outstandingMinor:50000,recordedAt:'2026-12-20T14:30:00Z',...over});
test('Dues lists what customers owe and collects part of it in cash',async({context,page})=>{
 await installOwner(context);
 let dues=[due(),due({paymentId:'60000000-0000-0000-0000-000000000002',billId:'70000000-0000-0000-0000-000000000002',billNumber:'TBL/000000057',customerId:'80000000-0000-0000-0000-000000000002',customerName:'Ravi Kumar',customerPhone:'+919800000002',dueMinor:120000,collectedMinor:20000,outstandingMinor:100000})];
 const collections=[];
 await context.route('**/api/tenants/current/billing/dues**',async route=>{
  const req=route.request();
  if(req.method()==='GET')return route.fulfill({json:{dues,outstandingMinor:dues.reduce((s,d)=>s+d.outstandingMinor,0)}});
  const body=req.postDataJSON();collections.push(body);
  dues=dues.map(d=>d.paymentId==='60000000-0000-0000-0000-000000000001'?{...d,collectedMinor:d.collectedMinor+body.amountMinor,outstandingMinor:d.outstandingMinor-body.amountMinor}:d);
  return route.fulfill({json:{id:'90000000-0000-0000-0000-000000000001',paymentId:'60000000-0000-0000-0000-000000000001',operationId:body.operationId,amountMinor:body.amountMinor,cashTenderedMinor:body.cashTenderedMinor,changeMinor:body.cashTenderedMinor-body.amountMinor,outstandingMinor:dues[0].outstandingMinor,collectedBy:'x',collectedAt:new Date().toISOString()}});
 });
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/billing/dues');
 await expect(page.getByRole('heading',{name:'Due Amount'})).toBeVisible();
 await expect(page.getByRole('status').filter({hasText:'Total Due Amount'})).toContainText('₹1,500.00');
 // Most owed first.
 const customers=page.locator('[data-customer]');
 await expect(customers.first()).toContainText('Ravi Kumar');
 const asha=customers.filter({hasText:'Asha Verma'});
 await asha.getByRole('button',{name:'Collect'}).click();
 await asha.getByLabel('Amount (₹)').fill('300');
 await asha.getByLabel('Cash received (₹)').fill('500');
 await expect(asha).toContainText('Change to return');
 await page.screenshot({path:'/tmp/shot-dues.png'});
 await asha.getByRole('button',{name:'Collect cash'}).click();
 await expect(page.getByRole('status').filter({hasText:'Collected 300.00'})).toContainText('Return change 200.00');
 expect(collections).toEqual([expect.objectContaining({amountMinor:30000,cashTenderedMinor:50000})]);
 await expect(asha).toContainText('Left ₹200.00');
});
