const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const outletId='30000000-0000-0000-0000-000000000001';
const ticket=(table,kitchenStatus,minutesAgo)=>({orderId:table,sessionId:'50000000-0000-0000-0000-000000000001',outletId,outletName:'Main hall',tableLabel:table,status:'confirmed',kitchenStatus,totalMinor:45000,itemCount:3,createdAt:new Date(Date.now()-minutesAgo*60000).toISOString()});
test('Today lists what needs attention and links to it',async({context,page})=>{
 await installOwner(context);
 await context.route('**/api/tenants/current/dashboard/summary',r=>r.fulfill({json:{outletId,grossRevenueMinor:1250000,ticketCount:14,avgTicketMinor:89286,occupiedTables:6,totalTables:12,openSessions:6,repeatGuests:4,totalGuests:30,lowStockCount:2,pendingKotCount:3,
  hourlyPace:[{hour:12,revenueMinor:500000,ticketCount:6},{hour:13,revenueMinor:750000,ticketCount:8}],tenderMix:[{method:'upi',amountMinor:800000,paymentCount:9},{method:'cash',amountMinor:450000,paymentCount:5}],
  liveTickets:[ticket('T4','ready',8),ticket('T7','queued',31),ticket('T2','preparing',6)]}}));
 await page.setViewportSize({width:1440,height:1000});
 await page.goto('/');
 const alerts=page.getByRole('region',{name:'Needs attention'});
 await expect(alerts.getByRole('link',{name:/1 order ready to serve.*Table T4/})).toHaveAttribute('href','/kitchen');
 await expect(alerts.getByRole('link',{name:/1 order waiting over 20 min.*Table T7/})).toBeVisible();
 await expect(alerts.getByRole('link',{name:/2 items low on stock/})).toHaveAttribute('href','/inventory');
 await page.screenshot({path:'/tmp/shot-today-alerts.png'});
});
