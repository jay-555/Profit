const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');

const tenantId='10000000-0000-0000-0000-000000000001';
const outlet='30000000-0000-0000-0000-000000000001';
const paneer={id:'70000000-0000-0000-0000-000000000001',name:'Paneer'};
const orderId='c1000000-0000-4000-8000-000000000001';
const paneerLine='c2000000-0000-4000-8000-000000000001';
const specialLine='c2000000-0000-4000-8000-000000000002';
const sessionId='50000000-0000-0000-0000-000000000077';

function sampleOrder(overrides={}){
  return {
    id:orderId,channel:'swiggy',externalOrderId:'SW-1001',status:'received',adapter:'simulated',
    sessionId:null,customerName:'Riya Shah',customerPhone:'9876543210',deliveryAddress:'12 MG Road, Jaipur',
    receivedAt:'2026-12-24T10:00:00Z',unmappedCount:1,
    items:[
      {id:paneerLine,externalName:'Paneer',externalCode:'PN',quantity:1,unitPrice:125,menuItemId:paneer.id,menuItemName:'Paneer',mapped:true},
      {id:specialLine,externalName:'Chef special',externalCode:null,quantity:1,unitPrice:180,menuItemId:null,menuItemName:null,mapped:false}
    ],
    ...overrides
  };
}

test('aggregator order appears in the queue with channel, alert, accept and unmapped flag',async({context,page})=>{
  let order=null;
  await installOwner(context,{scopedHandler:async({route,url,respond})=>{
    const path=url.pathname,method=route.request().method();
    const send=async(data,status=200)=>{await respond(data,status);return true;};
    if(method==='GET'&&path==='/api/tenants/current/channel-orders')return send({orders:order?[order]:[],simulatedFeed:true});
    if(method==='POST'&&path==='/api/tenants/current/channel-orders/simulate'){
      order=sampleOrder();
      return send(order,201);
    }
    if(method==='POST'&&path==='/api/tenants/current/channel-orders/'+orderId+'/map'){
      order=sampleOrder({unmappedCount:0,items:sampleOrder().items.map(item=>item.id===specialLine?{...item,mapped:true,menuItemId:paneer.id,menuItemName:'Paneer'}:item)});
      return send(order);
    }
    if(method==='POST'&&path==='/api/tenants/current/channel-orders/'+orderId+'/accept'){
      order=sampleOrder({status:'accepted',sessionId,unmappedCount:0,items:sampleOrder().items.map(item=>({...item,mapped:true,menuItemId:paneer.id,menuItemName:'Paneer'}))});
      return send(order);
    }
    if(method==='POST'&&path==='/api/tenants/current/channel-orders/'+orderId+'/reject'){
      order=sampleOrder({status:'rejected'});
      return send(order);
    }
    if(method==='GET'&&path==='/api/tenants/current/orders/active-bills'){
      const rows=order?.status==='accepted'?[{
        id:sessionId,sessionId,orderId:sessionId,orderNumber:'SWIGGYDELIV1',invoiceNumber:null,tables:'Delivery 1',
        customerName:'Riya Shah',type:'delivery',status:'in-kitchen',amount:305,amountKind:'estimate',
        updatedAt:'2026-12-24T10:01:00Z',consolidated:true,readyCount:0,sentCount:1,pickupToken:'1'
      }]:[];
      return send({rows,nextCursor:null});
    }
    if(method==='GET'&&path==='/api/tenants/current/menu/items')return send([paneer]);
    if(method==='GET'&&path==='/api/tenants/current/orders/session/'+sessionId)return send({orders:[],offset:0,limit:50,hasMore:false});
    if(method==='GET'&&path==='/api/tenants/current/live-tables')return send([]);
    return false;
  }});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/pos?mode=bills');
  await expect(page.getByRole('heading',{name:'Active bills'})).toBeVisible();
  await page.getByRole('button',{name:'Receive sample Swiggy order'}).click();
  await expect(page.getByRole('alert').filter({hasText:'New Swiggy order SW-1001'})).toBeVisible();
  await expect(page.getByRole('region',{name:'Active bills'})).toContainText('Swiggy');
  await expect(page.getByRole('region',{name:'Active bills'})).toContainText('SW-1001');
  await page.screenshot({path:'/opt/cursor/artifacts/p4-01-aggregator-queue-alert.png',fullPage:true});

  await page.getByRole('button',{name:'Review order'}).click();
  await expect(page.getByRole('complementary',{name:'Selected bill'})).toContainText('Unmapped item');
  await expect(page.getByRole('complementary',{name:'Selected bill'})).toContainText('Chef special');
  await expect(page.getByRole('button',{name:'Accept'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Reject'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/p4-01-unmapped-item-flagged.png',fullPage:true});
  await page.screenshot({path:'/opt/cursor/artifacts/p4-01-accept-reject-actions.png',fullPage:true});

  await page.getByLabel('Map to a menu dish').selectOption(paneer.id);
  await expect(page.getByRole('button',{name:'Accept'})).toBeEnabled();
  await page.getByRole('button',{name:'Accept'}).click();
  await expect(page.getByRole('region',{name:'Active bills'})).toContainText('Swiggy');
  await expect(page.getByRole('region',{name:'Active bills'})).toContainText('SW-1001');
  await expect(page.getByRole('button',{name:'Ready for pickup'})).toBeVisible();
});

test('channel sales appear on Reports',async({context,page})=>{
  await installOwner(context,{scopedHandler:async({route,url,respond})=>{
    if(url.pathname==='/api/tenants/current/reports/sales'){
      return respond({from:url.searchParams.get('from'),to:url.searchParams.get('to'),report:{
        from:url.searchParams.get('from'),to:url.searchParams.get('to'),outletId:outlet,
        settledBillCount:2,settledBillTotalMinor:62750,settledLineTotalMinor:62750,settledRoundingMinor:0,
        issuedBillCount:2,issuedTaxableMinor:59800,issuedTaxMinor:2950,issuedRoundingMinor:0,issuedTotalMinor:62750,
        discountMinor:0,discountedBillCount:0,
        items:[{name:'Paneer',variantName:null,quantity:2,taxableMinor:59800,taxMinor:2950,amountMinor:62750}],
        categories:[{name:'Mains',quantity:2,amountMinor:62750}],
        gst:[{rateBps:500,taxableMinor:59800,cgstMinor:1475,sgstMinor:1475,igstMinor:0,taxMinor:2950}],
        gstCgstMinor:1475,gstSgstMinor:1475,gstIgstMinor:0,
        payments:[{method:'cash',count:2,amountMinor:62750}],paymentTotalMinor:62750,dueCollectedMinor:0,dueCollectedCount:0,
        corrections:[],correctionsReady:true,duesReady:true,
        waiters:[{name:'Unassigned',count:2,amountMinor:62750}],
        channels:[{name:'Swiggy',count:1,amountMinor:26250},{name:'In-house',count:1,amountMinor:36500}]
      }}),true;
    }
  }});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/reports');
  await page.getByRole('tab',{name:'Channel sales'}).click();
  await expect(page.getByRole('cell',{name:'Swiggy'})).toBeVisible();
  await expect(page.getByRole('cell',{name:'In-house'})).toBeVisible();
  await page.screenshot({path:'/opt/cursor/artifacts/p4-01-channel-sales-reports.png',fullPage:true});
});
