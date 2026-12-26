const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const tableId='40000000-0000-0000-0000-000000000001';
const session='50000000-0000-0000-0000-000000000001';
const ticket={id:'81000000-0000-0000-0000-000000000001',stationId:'82000000-0000-0000-0000-000000000001',stationName:'Tandoor',status:'queued',version:0};
const revision='A'.repeat(64);
const order=(id,extra={})=>({id,tableId,tableLabel:'7',sessionId:null,subtotal:480,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+18e5).toISOString(),problem:null,
 lines:[{itemName:'Dal Makhani',variantName:'Large',optionNames:['Extra butter'],quantity:2,notes:'Less spicy',unitPrice:240}],...extra});

async function install(context,state,options={}){
 await installOwner(context,{...options,scopedHandler:async({route,url,respond})=>{
  const method=route.request().method(),path=url.pathname.replace('/api/tenants/current','');
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  if(path==='/guest-orders')return send({enabled:true,orders:state.orders});
  const decision=/^\/guest-orders\/([^/]+)\/(accept|decline)$/.exec(path);
  if(decision&&method==='POST'){
   state.decisions.push({id:decision[1],action:decision[2],body:route.request().postDataJSON()});
   state.orders=state.orders.filter(o=>o.id!==decision[1]);
   if(decision[2]==='accept')state.accepted=true;
   return send({sessionId:decision[2]==='accept'?session:null},decision[2]==='accept'?201:200);
  }
  if(path==='/live-tables')return send([{tableId,areaId:'main',areaName:'Main',label:'7',seats:4,status:state.running?'occupied':'available',version:1,sessionId:state.running?session:null,guestCount:state.running?2:null}]);
  if(path==='/kot/tickets')return send({tickets:state.accepted&&url.searchParams.get('status')==='queued'?[ticket]:[],offset:0,limit:20,hasMore:false});
  if(path==='/kot/tickets/'+ticket.id)return send({ticket,orderId:'o1',sessionId:session,kotNumber:1,placeLabel:'7',sentAt:new Date().toISOString(),guestQr:true,
   lines:[{id:'l1',itemName:'Dal Makhani',variantName:'Large',quantity:2,notes:'Less spicy',modifiers:[]}]});
  if(path==='/dining/sessions/'+session+'/ticket')return send({sessionId:session,sessionOpen:true,billIssued:false,ticketVersion:0,subtotal:0,unsentDraftCount:0,rounds:[]});
  if(path==='/menu/categories'||path==='/menu/items'||path==='/dining/waiters')return send([]);
  if(path==='/orders/effective-prices')return send({variants:[],options:[]});
  if(path==='/billing/sessions/'+session+'/bill-request')return send(method==='GET'?{status:'none',revision:null,billId:null}:{requestId:'r1',status:'ready'});
  if(path==='/billing/sessions/'+session+'/estimate')return send({revision,confirmedPayableMinor:25200,draftSubtotalMinor:0});
  if(path==='/billing/sessions/'+session+'/preview')return send({requestId:'r1',revision,previewFingerprint:'b'.repeat(64),
   totals:{totalMinor:25200,taxableMinor:24000,taxMinor:1200,roundingMinor:0,subtotalMinor:24000,discountMinor:0},
   lines:[{orderId:'o0',line:{orderItemId:'i0',itemName:'Paneer',quantity:1,unitMinor:24000,totalMinor:25200,taxComponents:[]}}]});
  return false;
 }});
 return state;
}
const start=(extra={})=>({orders:[],decisions:[],accepted:false,running:false,...extra});

test('staff are alerted to a guest order, accept it and see it marked in the kitchen',async({context,page})=>{
 const state=await install(context,start());
 await page.clock.install();
 await page.goto('/live-tables');
 await expect(page.getByRole('link',{name:'Guest orders'})).toBeVisible();
 state.orders=[order('g1')];
 await page.clock.fastForward(15000);
 const alert=page.getByRole('status').filter({hasText:'1 guest order is waiting · Table 7'});
 await expect(alert).toBeVisible();
 await alert.getByRole('link',{name:'Review'}).click();
 const card=page.locator('[data-order="g1"]');
 for(const text of ['Table 7','2 × Dal Makhani (Large)','Extra butter','Less spicy','₹480.00'])await expect(card).toContainText(text);
 await card.getByRole('button',{name:'Accept',exact:true}).click();
 await expect(page.getByText('No guest orders waiting')).toBeVisible();
 expect(state.decisions).toEqual([{id:'g1',action:'accept',body:{print:false}}]);
 await page.goto('/kitchen');
 await expect(page.getByRole('region',{name:'New',exact:true})).toContainText('KOT #1 · Table 7 · QR');
});

test('staff decline a guest order with a reason, and a bill already printed leaves only Decline',async({context,page})=>{
 const state=await install(context,start({orders:[order('g1',{sessionId:session,problem:'The bill for this table is already printed.'})]}));
 await page.setViewportSize({width:390,height:844});
 await page.goto('/guest-orders');
 const card=page.locator('[data-order="g1"]');
 await expect(card).toContainText('already printed');
 await expect(card.getByRole('button',{name:'Accept',exact:true})).toBeDisabled();
 await card.getByRole('button',{name:'Decline',exact:true}).click();
 const confirm=card.getByRole('button',{name:'Decline order'});
 await expect(confirm).toBeDisabled();
 await card.getByLabel("Reason shown on the guest's phone").fill('Your bill is ready at the counter.');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 await confirm.click();
 await expect(page.getByText('No guest orders waiting')).toBeVisible();
 expect(state.decisions).toEqual([{id:'g1',action:'decline',body:{reason:'Your bill is ready at the counter.'}}]);
});

test('the bill warns a cashier about guest orders nobody has accepted',async({context,page})=>{
 await install(context,start({running:true,orders:[order('g1',{sessionId:session}),order('g2',{sessionId:'another-visit',tableId:'another-table'})]}),
  {role:'cashier',permissions:['tenant:read','menu:read','tables:read','orders:read','billing:read','billing:checkout','billing:settle','payments:collect']});
 await page.goto('/ticket/session/'+session+'?bill=1');
 const bill=page.getByRole('dialog',{name:/^Bill/});
 await expect(bill).toContainText('1 guest order from this table still waits for staff');
 await expect(bill.getByRole('link',{name:'Review guest orders'})).toHaveCount(0);
 await expect(page.getByRole('link',{name:'Guest orders'})).toHaveCount(0);
 await page.goto('/guest-orders');
 await expect(page).toHaveURL(/unauthorized/);
});
