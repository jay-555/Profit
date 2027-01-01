const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');

const report={
  from:'2026-12-22',to:'2026-12-22',outletId:'30000000-0000-0000-0000-000000000001',
  settledBillCount:1,settledBillTotalMinor:36500,settledLineTotalMinor:36540,settledRoundingMinor:-40,
  issuedBillCount:3,issuedTaxableMinor:54800,issuedTaxMinor:2740,issuedRoundingMinor:-40,issuedTotalMinor:57500,
  discountMinor:1200,discountedBillCount:1,
  items:[
    {name:'Dal Makhani',variantName:null,quantity:1,taxableMinor:24000,taxMinor:1200,amountMinor:25200},
    {name:'Butter Naan',variantName:null,quantity:2,taxableMinor:10800,taxMinor:540,amountMinor:11340}
  ],
  categories:[{name:'Mains',quantity:3,amountMinor:36540}],
  gst:[{rateBps:500,taxableMinor:54800,cgstMinor:1370,sgstMinor:1370,igstMinor:0,taxMinor:2740}],
  gstCgstMinor:1370,gstSgstMinor:1370,gstIgstMinor:0,
  payments:[{method:'cash',count:1,amountMinor:20000},{method:'upi',count:1,amountMinor:16500}],
  paymentTotalMinor:36500,dueCollectedMinor:0,dueCollectedCount:0,
  corrections:[{kind:'void',count:1,amountMinor:500}],correctionsReady:true,duesReady:true,
  waiters:[{name:'Unassigned',count:1,amountMinor:36500}],
  channels:[{name:'In-house',count:1,amountMinor:36500}]
};

async function openReports(context,page,handler){
  await installOwner(context,{scopedHandler:handler});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/reports');
}

test('Reports show item, category, GST, payment and correction totals for a date range',async({context,page})=>{
  const seen=[];
  await openReports(context,page,async({route,url,respond})=>{
    if(url.pathname==='/api/tenants/current/reports/sales'){
      seen.push({from:url.searchParams.get('from'),to:url.searchParams.get('to'),outlet:route.request().headers()['x-outlet-id']});
      return respond({from:url.searchParams.get('from'),to:url.searchParams.get('to'),report}),true;
    }
  });
  await expect(page.getByRole('heading',{name:'Reports'})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Outlet'})).toHaveValue('Main hall');
  await page.getByLabel('From (IST)').fill('2026-12-22');
  await page.getByLabel('To (IST)').fill('2026-12-22');
  await page.getByRole('button',{name:'Show reports'}).click();
  await expect(page.getByRole('cell',{name:'Dal Makhani'})).toBeVisible();
  await expect(page.getByLabel('Report totals')).toContainText('₹365.00');
  await expect(page.getByText('Item total ₹365.40')).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/reports-item-wise.png',fullPage:true});

  await page.getByRole('tab',{name:'Category-wise'}).click();
  await expect(page.getByRole('tab',{name:'Category-wise'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('cell',{name:'Mains'})).toBeVisible();
  await expect(page.getByText('Category total')).toContainText('₹365.40');
  await page.screenshot({path:'/opt/cursor/artifacts/reports-category-wise.png',fullPage:true});

  await page.getByRole('tab',{name:'GST summary'}).click();
  await expect(page.getByRole('tab',{name:'GST summary'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('cell',{name:'5%'})).toBeVisible();
  await expect(page.getByLabel('Report totals')).toContainText('₹27.40');
  await page.screenshot({path:'/opt/cursor/artifacts/reports-gst-summary.png',fullPage:true});

  await page.getByRole('tab',{name:'Payments'}).click();
  await expect(page.getByRole('tab',{name:'Payments'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('cell',{name:'UPI'})).toBeVisible();
  await expect(page.getByRole('cell',{name:'Due Amount collected'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/reports-payments.png',fullPage:true});

  await page.getByRole('tab',{name:'Discounts, voids and refunds'}).click();
  await expect(page.getByRole('tab',{name:'Discounts, voids and refunds'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('cell',{name:'Discount'})).toBeVisible();
  await expect(page.getByRole('cell',{name:'void'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/reports-adjustments.png',fullPage:true});

  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export CSV'}).click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toContain('reports-adjustments-2026-12-22-to-2026-12-22.csv');
  expect(seen.at(-1)).toEqual(expect.objectContaining({from:'2026-12-22',to:'2026-12-22',outlet:'30000000-0000-0000-0000-000000000001'}));

  await page.getByRole('tab',{name:'Sales by waiter'}).click();
  await expect(page.getByRole('tab',{name:'Sales by waiter'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('cell',{name:'Unassigned'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/reports-sales-by-waiter.png',fullPage:true});

  await page.getByRole('tab',{name:'Channel sales'}).click();
  await expect(page.getByRole('tab',{name:'Channel sales'})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('cell',{name:'In-house'})).toBeVisible();
});

test('cashier without reporting access cannot open Reports',async({context,page})=>{
  await installOwner(context,{role:'cashier',permissions:['tenant:read','tables:read','orders:read','billing:read','billing:checkout','billing:settle','payments:collect','menu:read']});
  await page.goto('/reports');
  await expect(page).toHaveURL(/unauthorized/);
});
