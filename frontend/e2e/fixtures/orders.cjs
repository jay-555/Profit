const {installOwner}=require('./owner.cjs');
const base='/api/tenants/current';
const session='50000000-0000-0000-0000-000000000002';
async function installOrders(context,{custom=false, conflict=false, loseCreate=false, loseDispatch=false, kitchenConflict=false,loseBill=false,losePayment=false,loseReturn=false,staff={},available=false,takeaway=false,delivery=false,sessionBilling=false,freesTable=false}={}){
 const tenantId='10000000-0000-0000-0000-000000000001';
 const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
 const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:125,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
 const variant={id:'71000000-0000-0000-0000-000000000001',tenantId,menuItemId:dish.id,name:'Large',price:150,isAvailable:true,sortOrder:0};
 const unavailable={...variant,id:'71000000-0000-0000-0000-000000000002',name:'Small',sortOrder:1};
 const group={id:'72000000-0000-0000-0000-000000000001',tenantId,menuItemId:dish.id,name:'Extras',minSelections:1,maxSelections:1,sortOrder:0};
 const option={id:'73000000-0000-0000-0000-000000000001',tenantId,modifierGroupId:group.id,name:'Cheese',price:10,isAvailable:true,sortOrder:0};
 const alternate={...option,id:'73000000-0000-0000-0000-000000000002',name:'Butter',sortOrder:1};
 if(custom){dish.variants=[variant,unavailable];dish.modifierGroups=[{...group,options:[option,alternate]}];}
 const prices=custom?{variants:[{id:variant.id,price:175,isAvailable:true},{id:unavailable.id,price:100,isAvailable:false}],options:[{id:option.id,price:25,isAvailable:true},{id:alternate.id,price:15,isAvailable:true}]}:{variants:[],options:[]};
 const customized=(id,body)=>{
  const selected=prices.options.find(o=>o.id===body.modifierOptionIds?.[0]);
  if(body.variantId!==variant.id||body.modifierOptionIds?.length!==1||!selected)return null;
  return {id,menuItemId:dish.id,variantId:variant.id,itemName:dish.name,variantName:variant.name,taxCategory:'standard',unitPrice:175,quantity:body.quantity,notes:body.notes,modifiers:[{id:selected.id,modifierOptionId:selected.id,groupName:group.name,optionName:selected.id===option.id?option.name:alternate.name,unitPrice:selected.price}],lineTotal:(175+selected.price)*body.quantity};
 };
 const table={tableId:'40000000-0000-0000-0000-000000000001',areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
 const posTakeawaySession='50000000-0000-0000-0000-000000000099';
 let posTakeaway=null;
 let order=null,items=[],ticket=null,dispatch=null;
 const creditNotes=[],returnAttempts=[],freeAttempts=[],dispatchAttempts=[],kitchenActions=[],billAttempts=[],billPreviews=[],paymentAttempts=[],settlementAttempts=[]; let bill=null,issuedRequest=null,hidePaymentOnce=false;
 const ticketId='81000000-0000-0000-0000-000000000001',stationId='82000000-0000-0000-0000-000000000001';
 const mutations=[],events=[],createAttempts=[];
 const payments=[], requests=new Map();
 const paid=()=>payments.reduce((sum,p)=>sum+p.amountMinor,0);
 if(available||takeaway||delivery) Object.assign(table,{sessionId:null,status:'available',guestCount:null});
 // Takeaway mode: the fixture's single session is opened as takeaway token 1 instead of on table T1.
 let takeawaySession=null;const takeawayOpenings=[],takeawayCloses=[];
 let deliverySession=null;const deliveryOpenings=[],deliveryCloses=[];
 if(available) Object.assign(table,{sessionId:null,status:'available',guestCount:null});
 let sessionRequest=null;
 const sessionRevision='A'.repeat(64);
 if(sessionBilling){
  order={id:'80000000-0000-0000-0000-000000000001',sessionId:session,status:'confirmed',currency:'INR',version:2};
  items=[{id:'90000000-0000-0000-0000-000000000001',menuItemId:dish.id,variantId:null,itemName:dish.name,variantName:null,taxCategory:'standard',unitPrice:dish.basePrice,quantity:1,notes:null,modifiers:[],lineTotal:dish.basePrice}];
  ticket={id:ticketId,stationId,stationName:'Hot kitchen',status:'served',version:3};
 }
 const audit=(eventType,reason=null)=>events.push({version:order.version,eventType,reason,actorId:'20000000-0000-0000-0000-000000000001',occurredAt:'2026-12-06T10:00:00Z'});
 const subtotal=()=>items.reduce((sum,i)=>sum+i.lineTotal,0);
 const details=()=>({order,items,subtotal:subtotal()});
 const ticketSession=()=>takeawaySession?session:session;
 const ticketBody=()=>{
  const rounds=[];
  if(order&&items.length){
   const kitchenStatus=ticket?ticket.status:(order.status==='draft'?'not_sent':'queued');
   rounds.push({
    orderId:order.id,kotNumber:order.status==='draft'?0:1,status:order.status,sentBy:'u',
    sentAt:order.status==='draft'?null:'2026-12-06T10:00:00Z',
    kitchenTickets:ticket?[ticket]:[],cancellations:[],prints:[],
    lines:items.map(i=>({itemId:i.id,menuItemId:i.menuItemId,variantId:i.variantId,itemName:i.itemName,variantName:i.variantName,quantity:i.quantity,notes:i.notes,modifiers:(i.modifiers||[]).map(m=>m.optionName),modifierOptionIds:i.modifierOptionIds||[],lineTotal:i.lineTotal,kitchenStatus}))
   });
  }
  return {sessionId:ticketSession(),sessionOpen:!!table.sessionId||!!takeawaySession||!!deliverySession,billIssued:!!bill,ticketVersion:1,subtotal:subtotal(),unsentDraftCount:order?.status==='draft'?1:0,rounds};
 };
 const sessionTotals=()=>{
  const lines=items.map(i=>{const grossMinor=Math.round(i.unitPrice*100)*i.quantity,component=Math.round(grossMinor*0.025);return {orderItemId:i.id,itemName:i.itemName,variantName:i.variantName,quantity:i.quantity,unitMinor:Math.round(i.unitPrice*100),modifierMinor:0,modifiers:[],grossMinor,itemDiscountMinor:0,billDiscountMinor:0,serviceMinor:0,taxableMinor:grossMinor,taxMinor:component*2,totalMinor:grossMinor+component*2,policy:{priceMode:0,treatment:1},taxComponents:['CGST','SGST'].map(code=>({code,rateBps:250,amountMinor:component}))};});
  const subtotalMinor=lines.reduce((a,l)=>a+l.grossMinor,0),taxMinor=lines.reduce((a,l)=>a+l.taxMinor,0);
  return {lines,totals:{subtotalMinor,discountMinor:0,serviceMinor:0,taxableMinor:subtotalMinor,taxMinor,roundingMinor:0,totalMinor:subtotalMinor+taxMinor}};
 };
 const scopedHandler=async({route,url,headers,respond,actorId,permissions})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  if(method==='GET'&&path===base+'/payment-preferences/collection')return send({cash:true,upi:true,debitCard:false,creditCard:true,other:true});
  if(path.startsWith(base+'/billing/')){
   if(headers['x-outlet-id']!=='30000000-0000-0000-0000-000000000001'||headers['x-tenant-id']!==tenantId)return send({detail:'Wrong scope'},403);
   const root=base+'/billing',fingerprint='a'.repeat(64),billId='91000000-0000-0000-0000-000000000001';
   const valid=p=>order?.status==='confirmed'&&ticket?.status==='served'&&p?.orderId===order.id&&p.expectedOrderVersion===order.version&&Array.isArray(p.itemDiscounts)&&!p.itemDiscounts.length&&p.billDiscount===null;
   const snapshot=()=>{
    const lines=items.map(i=>{const grossMinor=Math.round(i.unitPrice*100)*i.quantity,component=Math.round(grossMinor*0.025);return {orderItemId:i.id,itemName:i.itemName,variantName:i.variantName,quantity:i.quantity,unitMinor:Math.round(i.unitPrice*100),modifierMinor:0,modifiers:[],grossMinor,itemDiscountMinor:0,billDiscountMinor:0,serviceMinor:0,taxableMinor:grossMinor,taxMinor:component*2,totalMinor:grossMinor+component*2,policy:{priceMode:0,treatment:1},taxComponents:['CGST','SGST'].map(code=>({code,rateBps:250,amountMinor:component}))};});
    const subtotalMinor=lines.reduce((a,l)=>a+l.grossMinor,0),taxMinor=lines.reduce((a,l)=>a+l.taxMinor,0);
    return {orderId:order.id,orderVersion:order.version,currency:'INR',calculationVersion:'fixture',lines,totals:{subtotalMinor,discountMinor:0,serviceMinor:0,taxableMinor:subtotalMinor,taxMinor,roundingMinor:0,totalMinor:subtotalMinor+taxMinor}};
   };
   if(method==='POST'&&path===root+'/preview'){
    const p=route.request().postDataJSON();billPreviews.push(p);
    return valid(p)?send({...snapshot(),previewFingerprint:fingerprint}):send({detail:'Not eligible'},409);
   }
   if(method==='GET'&&path===root+'/bills'){
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??50);
    const number=url.searchParams.get('number'),status=url.searchParams.get('status'),from=url.searchParams.get('from'),to=url.searchParams.get('to');
    const match=bill&&(!number||number===bill.billNumber)&&(!status||status===bill.status)&&(!from||Date.parse(bill.issuedAt)>=Date.parse(from))&&(!to||Date.parse(bill.issuedAt)<Date.parse(to));
    const rows=match?[{id:bill.id,orderId:bill.orderId,sessionId:bill.sessionId??session,billNumber:bill.billNumber,currency:bill.currency||'INR',status:bill.status,totalMinor:bill.totals.totalMinor,issuedAt:bill.issuedAt,orderStatus:order.status,sessionClosed:!table.sessionId}]:[];
    return send({bills:rows.slice(offset,offset+limit),offset,limit,hasMore:rows.length>offset+limit});
   }
   if(method==='POST'&&path===root+'/bills'){
    const b=route.request().postDataJSON();billAttempts.push(b);
    if(bill)return JSON.stringify(b)===JSON.stringify(issuedRequest)?send(bill):send({detail:'Already issued'},409);
    if(!valid(b.preview)||!b.operationId||b.previewFingerprint!==fingerprint)return send({detail:'Invalid issuance'},409);
    issuedRequest=b;bill={...snapshot(),id:billId,billNumber:'TEST/000000001',status:'issued',version:0,issuedAt:'2026-12-06T10:00:00Z'};
    if(loseBill){loseBill=false;await route.abort();return true;}
    return send(bill,201);
   }
   if(method==='POST'&&order&&path===root+'/orders/'+order.id+'/complete'){
    const b=route.request().postDataJSON();settlementAttempts.push(b);
    if(!bill||bill.status!=='paid'||ticket?.status!=='served')return send({detail:'Not settled'},409);
    if(order.status==='completed'&&order.version===b.expectedVersion+1)return send({orderId:order.id,billId,orderVersion:order.version,status:'completed'});
    if(order.status!=='confirmed'||order.version!==b.expectedVersion)return send({detail:'Stale order'},409);
    order={...order,status:'completed',version:order.version+1};audit('completed');if(takeawaySession)takeawaySession.closed=true;if(deliverySession)deliverySession.closed=true;
    return send({orderId:order.id,billId,orderVersion:order.version,status:'completed'});
   }
   if(method==='GET'&&order&&path===root+'/orders/'+order.id+'/bill')return bill?send(bill):send({detail:'Bill not found'},404);
   if(bill&&path===root+'/bills/'+billId+'/payments'){
    if(method==='GET'){
     if(hidePaymentOnce){hidePaymentOnce=false;return send({detail:'Ledger temporarily unavailable'},503);}
     return send({billId,currency:'INR',status:bill.status,version:bill.version,totalMinor:bill.totals.totalMinor,paidMinor:paid(),remainingMinor:bill.totals.totalMinor-paid(),payments});
    }
    if(method==='POST'){
     const b=route.request().postDataJSON();paymentAttempts.push(b);
     const prior=requests.get(b.operationId);
     if(prior)return JSON.stringify(b)===JSON.stringify(prior.body)?send(prior.payment):send({detail:'Payment conflict'},409);
     const methods=['cash','upi','debit_card','credit_card'],tip=b.tipMinor??0;
     if(!b.operationId||b.expectedVersion!==bill.version||!Number.isSafeInteger(b.amountMinor)||b.amountMinor<=0||b.amountMinor>bill.totals.totalMinor-paid()||!(methods.includes(b.method)||b.method==='other'&&b.note)||!Number.isSafeInteger(tip)||tip<0||b.method==='debit_card'||(b.method==='cash'?b.cashTenderedMinor<b.amountMinor:b.cashTenderedMinor!==null))return send({detail:'Invalid payment'},400);
     const payment={id:require('node:crypto').randomUUID(),billId,operationId:b.operationId,method:b.method==='other'?10:methods.indexOf(b.method),tipMinor:tip,note:b.note??null,amountMinor:b.amountMinor,cashTenderedMinor:b.cashTenderedMinor,changeMinor:b.method==='cash'?b.cashTenderedMinor-b.amountMinor:0,remainingMinor:bill.totals.totalMinor-paid()-b.amountMinor,resultingBillVersion:bill.version+1,recordedBy:actorId,recordedAt:'2026-12-06T10:00:00Z'};
     requests.set(b.operationId,{body:b,payment});
     payments.push(payment);
     bill={...bill,status:payment.remainingMinor?'partially_paid':'paid',version:payment.resultingBillVersion};
     if(losePayment){losePayment=false;hidePaymentOnce=true;await route.abort();return true;}
     return send(payment,201);
    }
   }
   if(method==='GET'&&bill&&path===root+'/bills/'+billId+'/receipt')return send({bill:{...bill,issuedAt:bill.issuedAt||'2026-12-06T10:00:00Z',lines:(bill.lines||[]).map(l=>l.line||l)},sellerLegalName:'Fixture Restaurant',sellerAddress:'Fixture address',gstin:'FIXTUREGSTIN',paperWidth:58,footer:'Thank you',showPayment:true,paidMinor:paid(),remainingMinor:bill.totals.totalMinor-paid(),payments,customerName:deliverySession?.dto.customerName??null,customerPhone:deliverySession?.dto.customerPhone??null,deliveryAddress:deliverySession?.dto.address??null,layout:{tradingName:'Fixture Restaurant',outletName:'Fixture',phone:null,fssai:null,showGstin:true,showFssai:false,showAddress:true,showPhone:false,showLegalName:false,header:'',headerAlign:'center',textSize:'normal',showItemRate:true,showModifiers:true,showItemTax:false,showCustomer:true,showDeliveryAddress:true}});
   if(method==='GET'&&bill&&path===root+'/bills/'+billId+'/corrections')return send([]);
   if(method==='GET'&&path===root+'/history'&&url.searchParams.get('limit')==='20'){
    // The Sales return window lists paid bills.
    const number=url.searchParams.get('number'),row=bill?.status==='paid'&&(!number||bill.billNumber===number||Number(bill.billNumber.split('/')[1])===Number(number));
    return send({bills:row?[{id:billId,orderId:null,sessionId:session,billNumber:bill.billNumber,currency:'INR',status:'paid',totalMinor:bill.totals.totalMinor,issuedAt:bill.issuedAt,orderStatus:'completed',sessionClosed:true,customerName:null,complimentary:!!bill.complimentary,replaced:false}]:[],offset:0,limit:20,hasMore:false});
   }
   if(bill&&path===root+'/bills/'+billId+'/returns'){
    const back=id=>creditNotes.flatMap(n=>n.lines).filter(l=>l.billLineId===id).reduce((n,l)=>n+l.quantity,0);
    const part=(amount,l,from,n)=>Math.round(amount*(from+n)/l.quantity)-Math.round(amount*from/l.quantity);
    const lines=(bill.lines||[]).map(l=>l.line||l).map(l=>({...l,id:'92'+l.orderItemId.slice(2)}));
    const refundable=paid()-creditNotes.reduce((n,c)=>n+c.totalMinor,0);
    if(method==='GET')return send({billId,billNumber:bill.billNumber,issuedAt:bill.issuedAt,totalMinor:bill.totals.totalMinor,roundingMinor:bill.totals.roundingMinor,refundableMinor:refundable,
     blocked:bill.status!=='paid'?'return_not_paid':refundable?null:'return_nothing_left',refundMethod:'cash',returns:creditNotes,
     lines:lines.map(l=>({billLineId:l.id,orderItemId:l.orderItemId,name:l.itemName,quantity:l.quantity,share:false,returned:back(l.id),totalMinor:l.totalMinor,amounts:Array.from({length:l.quantity-back(l.id)},(_,i)=>part(l.totalMinor,l,back(l.id),i+1))}))});
    const body=route.request().postDataJSON();returnAttempts.push(body);
    if(body.approverPin!=='246810')return send({code:'approval_invalid'},403);
    const saved=requests.get(body.operationId);
    if(saved)return send(saved);
    const noteLines=body.lines.map(p=>{const l=lines.find(x=>x.id===p.billLineId),from=back(l.id);
     const taxComponents=l.taxComponents.map(c=>({code:c.code,rateBps:c.rateBps,amountMinor:part(c.amountMinor,l,from,p.quantity)})),totalMinor=part(l.totalMinor,l,from,p.quantity);
     return {billLineId:l.id,orderItemId:l.orderItemId,name:l.itemName,quantity:p.quantity,totalMinor,taxableMinor:totalMinor-taxComponents.reduce((n,c)=>n+c.amountMinor,0),taxComponents};});
    const totalMinor=noteLines.reduce((n,l)=>n+l.totalMinor,0),taxableMinor=noteLines.reduce((n,l)=>n+l.taxableMinor,0);
    if(totalMinor!==body.expectedTotalMinor)return send({code:'return_changed'},409);
    const note={id:body.operationId,creditNoteNumber:'CN/TEST/00000'+(creditNotes.length+1),createdAt:'2026-12-06T10:30:00Z',reasonCode:body.reasonCode,note:body.note,refundMethod:body.refundMethod,taxableMinor,taxMinor:totalMinor-taxableMinor,roundingMinor:0,totalMinor,lines:noteLines};
    creditNotes.push(note);requests.set(body.operationId,note);
    if(loseReturn){loseReturn=false;await route.abort();return true;}
    return send(note);
   }
   if(method==='GET'&&bill&&path===root+'/bills/'+billId)return send(bill);
   if(method==='GET'&&bill&&path===root+'/bills/'+billId+'/events')return send({events:[{version:0,eventType:'issued',actorId:'20000000-0000-0000-0000-000000000001',occurredAt:'2026-12-06T10:00:00Z'}],offset:0,limit:50,hasMore:false});
   if(sessionBilling&&method==='GET'&&path===root+'/bill-requests'){
    const wanted=url.searchParams.get('sessionId');
    const row=sessionRequest&&(!wanted||wanted===session)?[{request:{requestId:sessionRequest,sessionId:session,revision:sessionRevision,requestedAt:'2026-12-06T10:00:00Z',status:'ready'},tableLabels:['T1'],blocker:null,billId:null,settled:false}]:[];
    return send({items:row,offset:0,limit:20});
   }
   if(method==='GET'&&path===root+'/sessions/'+session+'/bill-request'){
    if(bill&&bill.status==='paid')return send({status:'settled',revision:null,billId:bill.id,freeBills:true});
    if(bill)return send({status:'issued',revision:sessionRevision,billId:bill.id,freeBills:true});
    if(ticket&&ticket.status!=='served')return send({status:'waiting',revision:sessionRevision,billId:null});
    return send({status:sessionRequest?'ready':'none',revision:sessionRequest?sessionRevision:null,billId:null,freeBills:true});
   }
   if(method==='GET'&&path===root+'/sessions/'+session+'/estimate')
    return send({sessionId:session,currency:'INR',issued:!!bill,asOf:new Date().toISOString(),revision:sessionRevision,calculationVersion:'checkout-discounts-v1',draftSubtotalMinor:0,confirmedPayableMinor:sessionTotals().totals.totalMinor});
   if(sessionBilling&&method==='GET'&&path===root+'/sessions/'+session+'/estimate')
    return send({sessionId:session,currency:'INR',issued:false,asOf:new Date().toISOString(),revision:sessionRevision,calculationVersion:'checkout-discounts-v1',draftSubtotalMinor:0,confirmedPayableMinor:13125});
   if(method==='POST'&&path===root+'/sessions/'+session+'/bill-request'){
    const body=route.request().postDataJSON();
    if(body.expectedRevision!==sessionRevision||!body.operationId)return send({detail:'Stale revision'},409);
    sessionRequest=sessionRequest??'a1000000-0000-4000-8000-000000000001';
    return send({requestId:sessionRequest,sessionId:session,revision:sessionRevision,requestedAt:'2026-12-06T10:00:00Z',status:'ready'});
   }
   if(method==='POST'&&path===root+'/sessions/'+session+'/preview'){
    const body=route.request().postDataJSON();
    if(!sessionRequest||body.requestId!==sessionRequest)return send({detail:'Stale request'},409);
    const snap=sessionTotals();
    return send({requestId:sessionRequest,revision:sessionRevision,previewFingerprint:'b'.repeat(64),totals:snap.totals,lines:snap.lines.map(line=>({orderId:order.id,line}))});
   }
   if(method==='POST'&&path===root+'/sessions/'+session+'/issue'){
    const body=route.request().postDataJSON();billAttempts.push(body);
    const snap=sessionTotals();
    if(bill)return send({requestId:sessionRequest,revision:sessionRevision,previewFingerprint:'b'.repeat(64),totals:bill.totals,lines:(bill.lines||[]).map(line=>({orderId:order.id,line:line.line||line})),billId:bill.id,billNumber:bill.billNumber,issuedAt:bill.issuedAt});
    bill={id:'91000000-0000-0000-0000-000000000001',sessionId:session,orderId:null,billNumber:'TEST/000000001',status:'issued',version:0,issuedAt:'2026-12-06T10:00:00Z',currency:'INR',totals:snap.totals,lines:snap.lines};
    if(order)order={...order,status:'completed',version:order.version+1};
    if(loseBill){loseBill=false;await route.abort();return true;}
    return send({requestId:sessionRequest,revision:sessionRevision,previewFingerprint:'b'.repeat(64),totals:snap.totals,lines:snap.lines.map(line=>({orderId:order.id,line})),billId:bill.id,billNumber:bill.billNumber,issuedAt:bill.issuedAt},201);
   }
   // A free bill: everything taken off, no tax, closed in the same call. Someone who may not cancel orders needs a manager.
   if(method==='POST'&&path===root+'/sessions/'+session+'/complimentary'){
    const body=route.request().postDataJSON();freeAttempts.push(body);
    if(!permissions.includes('orders:cancel')&&body.approverPin!=='246810')return send({code:body.approverPin?'approval_invalid':'approval_required'},403);
    if(bill?bill.id!==body.billId||payments.length:!sessionRequest||body.requestId!==sessionRequest||body.expectedRevision!==sessionRevision)return send({code:'stale_request'},409);
    const snap=sessionTotals(),replaced=!!bill;
    const lines=snap.lines.map(l=>({...l,billDiscountMinor:l.grossMinor,taxableMinor:0,taxMinor:0,totalMinor:0,taxComponents:l.taxComponents.map(c=>({...c,amountMinor:0}))}));
    const totals={subtotalMinor:snap.totals.subtotalMinor,discountMinor:snap.totals.subtotalMinor,serviceMinor:0,taxableMinor:0,taxMinor:0,roundingMinor:0,totalMinor:0};
    bill={id:billId,sessionId:session,orderId:null,billNumber:replaced?'TEST/000000002':'TEST/000000001',status:'paid',version:1,issuedAt:'2026-12-06T10:00:00Z',currency:'INR',complimentary:body.reasonCode,totals,lines};
    if(order)order={...order,status:'completed',version:order.version+1};
    if(takeawaySession)takeawaySession.closed=true;
    if(deliverySession)deliverySession.closed=true;
    return send({bill:{billId,billNumber:bill.billNumber,issuedAt:bill.issuedAt,complimentary:body.reasonCode,totals,lines:lines.map(line=>({orderId:order.id,line}))},settlement:{billId,settledAt:'2026-12-06T10:06:00Z',completedOrders:[order.id]}});
   }
   if(method==='POST'&&path===root+'/sessions/'+session+'/settle'){
    const body=route.request().postDataJSON();settlementAttempts.push(body);
    if(!bill||bill.status!=='paid')return send({detail:'Not settled'},409);
    if(order)order={...order,status:'completed',version:order.version+1};
    if(takeawaySession)takeawaySession.closed=true;
    if(deliverySession)deliverySession.closed=true;
    return send({sessionId:session,billId:bill.id,expectedBillVersion:bill.version,operationId:body.operationId,settledAt:'2026-12-06T10:06:00Z'});
   }
   if(sessionBilling&&method==='POST'&&path===root+'/sessions/'+session+'/bill-request'){
    const body=route.request().postDataJSON();
    if(body.expectedRevision!==sessionRevision||!body.operationId)return send({detail:'Stale revision'},409);
    sessionRequest=sessionRequest??'a1000000-0000-4000-8000-000000000001';
    return send({requestId:sessionRequest,sessionId:session,revision:sessionRevision,requestedAt:'2026-12-06T10:00:00Z',status:'ready'});
   }
   if(sessionBilling&&method==='POST'&&path===root+'/sessions/'+session+'/preview'){
    const body=route.request().postDataJSON();
    if(!sessionRequest||body.requestId!==sessionRequest||body.expectedRevision!==sessionRevision)return send({detail:'Stale request'},409);
    return send({sessionId:session,requestId:sessionRequest,revision:sessionRevision,currency:'INR',previewFingerprint:'b'.repeat(64),totals:{totalMinor:13125,taxableMinor:12500,taxMinor:625,roundingMinor:0},lines:[{orderId:order.id,line:{orderItemId:items[0].id,itemName:items[0].itemName,quantity:1,totalMinor:13125}}],coverage:[{orderId:order.id,version:order.version}]});
   }
   return send({detail:'Unknown billing operation'},404);
  }
  if(path.startsWith(base+'/kot/')){
   if(headers['x-outlet-id']!=='30000000-0000-0000-0000-000000000001')return send({detail:'Wrong outlet'},403);
   const root=base+'/kot/tickets';
   if(method==='GET'&&order&&path===base+'/kot/orders/'+order.id+'/tickets')return send(ticket?[ticket]:[]);
   if(method==='POST'&&path===base+'/kot/dispatch'){
    const body=route.request().postDataJSON();dispatchAttempts.push(body);
    if(!order||order.status!=='confirmed'||body.orderId!==order.id||body.version!==order.version||!body.dispatchId)return send({detail:'Invalid dispatch'},409);
    if(ticket)return body.dispatchId===dispatch?send([ticket]):send({detail:'Already dispatched'},409);
    dispatch=body.dispatchId;ticket={id:ticketId,stationId,stationName:'Hot kitchen',status:'queued',version:0};
    if(loseDispatch){loseDispatch=false;await route.abort();return true;}
    return send([ticket],201);
   }
   if(method==='GET'&&path===root){
    const offset=Number(url.searchParams.get('offset')),limit=Number(url.searchParams.get('limit'));
    const rows=ticket&&ticket.status===url.searchParams.get('status')?[ticket]:[];
    return send({tickets:rows.slice(offset,offset+limit),offset,limit,hasMore:rows.length>offset+limit});
   }
   if(ticket&&method==='GET'&&path===root+'/'+ticketId)return send({ticket,orderId:order.id,sessionId:session,kotNumber:1,placeLabel:deliverySession?'Delivery 1':takeawaySession?'Token 1':table.label,sentAt:new Date(Date.now()-8*60000).toISOString(),lines:items.map(i=>({id:i.id,itemName:i.itemName,variantName:i.variantName,quantity:i.quantity,notes:i.notes,modifiers:i.modifiers}))});
   if(ticket&&method==='POST'&&path===root+'/'+ticketId+'/print'){
    const body=route.request().postDataJSON();
    if(!body?.operationId||body.outcome!=='printed')return send({detail:'Provide a ticket, operation and a printed outcome.'},400);
    return send({id:'83000000-0000-0000-0000-000000000001',ticketId,status:'printed',attempt:1,operationId:body.operationId},201);
   }
   if(method==='POST'&&path==='/api/tenants/current/kot/print-jobs/83000000-0000-0000-0000-000000000001/retry'){
    const body=route.request().postDataJSON();
    if(body?.outcome!=='printed')return send({detail:'This ticket was already printed. Reprint starts a new attempt only after a failure.'},409);
    return send({id:'83000000-0000-0000-0000-000000000001',ticketId,status:'printed',attempt:2,operationId:'83000000-0000-0000-0000-000000000002'});
   }
   if(ticket&&method==='POST'&&path.startsWith(root+'/'+ticketId+'/')){
    const action=path.split('/').pop(),body=route.request().postDataJSON();
    kitchenActions.push({action,version:body.version});
    if(kitchenConflict){kitchenConflict=false;return send({detail:'Stale ticket'},409);}
    const next={queued:['start','preparing'],preparing:['ready','ready'],ready:['serve','served']}[ticket.status];
    if(!next||next[0]!==action||body.version!==ticket.version)return send({detail:'Invalid transition'},409);
    ticket={...ticket,status:next[1],version:ticket.version+1};return send(ticket);
   }
   return send({detail:'Unknown kitchen operation'},404);
  }
  if(method==='POST'&&path===base+'/live-tables/customers/lookup'){
   const body=route.request().postDataJSON();
   return send({customer:body.phone?{name:null,visits:0}:null});
  }
  if(path===base+'/live-tables/takeaways'||path.startsWith(base+'/live-tables/takeaways/')){
   if(!takeaway)return send({detail:'Takeaway is not enabled for this restaurant.'},404);
   if(method==='GET'&&path===base+'/live-tables/takeaways')return send(takeawaySession&&!takeawaySession.closed?[takeawaySession.dto]:[]);
   if(method==='POST'&&path===base+'/live-tables/takeaways'){
    if(!permissions.includes('tables:manage'))return send({},403);
    const body=route.request().postDataJSON();takeawayOpenings.push(body);
    if(takeawaySession&&takeawaySession.operationId===body.operationId)return send(takeawaySession.dto);
    if(takeawaySession)return send({detail:'Fixture supports one takeaway'},409);
    takeawaySession={operationId:body.operationId,closed:false,dto:{sessionId:session,tokenNumber:1,serviceDate:'2026-12-20',openedAt:'2026-12-20T10:00:00Z',customerName:body.customer?.name??null}};
    return send(takeawaySession.dto);
   }
   if(method==='POST'&&path===base+'/live-tables/takeaways/'+session+'/close'){
    takeawayCloses.push(session);
    if(order&&order.status!=='completed'&&order.status!=='cancelled')return send({detail:'Finish or cancel the open orders before closing this takeaway.'},409);
    if(takeawaySession)takeawaySession.closed=true;return send(null,204);
   }
   return send({detail:'Unknown takeaway route'},404);
  }
  if(path===base+'/live-tables/deliveries'||path.startsWith(base+'/live-tables/deliveries/')){
   if(!delivery)return send({detail:'Delivery needs the delivery_orders database migration.'},503);
   if(method==='GET'&&path===base+'/live-tables/deliveries')return send(deliverySession&&!deliverySession.closed?[deliverySession.dto]:[]);
   if(method==='POST'&&path===base+'/live-tables/deliveries'){
    if(!permissions.includes('tables:manage'))return send({},403);
    const body=route.request().postDataJSON();deliveryOpenings.push(body);
    if(!body.customer?.phone||!body.customer?.name||!body.address)return send({detail:'Enter the customer phone, name and delivery address.'},400);
    if(deliverySession&&deliverySession.operationId===body.operationId)return send(deliverySession.dto);
    if(deliverySession)return send({detail:'Fixture supports one delivery'},409);
    deliverySession={operationId:body.operationId,closed:false,dto:{sessionId:session,tokenNumber:1,serviceDate:'2026-12-24',openedAt:'2026-12-24T10:00:00Z',customerName:body.customer.name,customerPhone:body.customer.phone,address:body.address}};
    return send(deliverySession.dto);
   }
   if(method==='POST'&&path===base+'/live-tables/deliveries/'+session+'/close'){
    deliveryCloses.push(session);
    if(order&&order.status!=='completed'&&order.status!=='cancelled')return send({detail:'Finish or cancel the open orders before closing this delivery.'},409);
    if(deliverySession)deliverySession.closed=true;return send(null,204);
   }
   if(method==='PUT'&&path===base+'/live-tables/deliveries/'+session+'/address'){
    const body=route.request().postDataJSON();
    if(deliverySession)deliverySession.dto={...deliverySession.dto,address:body.address};
    return send(deliverySession?.dto??{});
   }
   return send({detail:'Unknown delivery route'},404);
  }
  if(method==='POST'&&path.startsWith(base+'/live-tables/'+table.tableId+'/')){
    if(!permissions.includes('tables:manage'))return send({},403);
    const action=path.split('/').pop(), body=route.request().postDataJSON();
    if(body.version!==table.version)return send({detail:'Table changed'},409);
    if(action==='open'&&table.status==='available')
     Object.assign(table,{status:'occupied',sessionId:session,guestCount:body.guestCount});
    else if(action==='close'&&table.status==='occupied'&&(!order||order.status==='completed'))
     Object.assign(table,{status:'available',sessionId:null,guestCount:null});
    else if(action==='ready'&&table.status==='cleaning')table.status='available';
    else return send({detail:'Resolve open orders first'},409);
    table.version++;
    return send(null);
   }
  if(method==='GET'){
   if(path===base+'/channel-orders')return send({orders:[],simulatedFeed:true});
   if(path===base+'/orders/active-bills'){
    const query=(url.searchParams.get('query')??'').toLowerCase().replace(/^#/,'');
    const reference=order?.id.replaceAll('-','').slice(0,12).toUpperCase();
    const takeawayOpen=order&&order.sessionId===posTakeawaySession&&items.length&&order.status!=='cancelled';
    const deliveryOpen=!!deliverySession&&order&&items.length&&order.status!=='cancelled';
    const place=deliveryOpen?'Delivery 1':takeawayOpen?'Takeaway P001':table.label;
    const matching=order&&items.length&&order.status!=='cancelled'&&[reference,place,deliverySession?.dto.customerName]
      .some(value=>value?.toLowerCase().includes(query));
    return send({rows:matching?[{id:order.id,sessionId:order.sessionId,orderId:order.id,orderNumber:reference,
      invoiceNumber:null,tables:place,customerName:deliveryOpen?deliverySession.dto.customerName:null,type:deliveryOpen?'delivery':takeawayOpen?'takeaway':'dine-in',status:order.status==='draft'?'draft':'in-kitchen',
      amount:subtotal(),amountKind:'estimate',updatedAt:'2026-12-06T10:00:00Z',consolidated:false,readyCount:0,sentCount:ticket?1:0,pickupToken:takeawayOpen?'P001':null}]:[],nextCursor:null});
   }
   if(path===base+'/live-tables')return send([table]);
   if(freesTable&&path===base+'/live-tables/'+table.tableId)return send(table);
   if(path===base+'/menu/favourites')return send({available:false,itemIds:[]});
   if(path===base+'/live-tables/customer-capture')return send({mode:delivery?'optional':'off'});
   if(path===base+'/live-tables/sessions/'+session+'/customer')return send({customer:deliverySession?{phone:deliverySession.dto.customerPhone,name:deliverySession.dto.customerName}:null});
   if(path===base+'/billing-rules')return send({roundToRupee:false,cashierDiscountLimitBps:0,cashierDiscountCapMinor:null,configured:true,duesEnabled:false});
   if(path===base+'/dining/sessions/'+session+'/ticket')return send(ticketBody());
   if(path===base+'/orders/session/'+session+'/visit')return send(deliverySession?{sessionId:session,kind:'delivery',pickupToken:'1',guestCount:1,tables:[]}:takeawaySession?{sessionId:session,kind:'takeaway',pickupToken:'1',guestCount:1,tables:[]}:{sessionId:session,kind:'dine-in',pickupToken:null,guestCount:table.guestCount??2,tables:[{areaName:table.areaName,label:table.label,guestCount:table.guestCount??2}]});
   if(path===base+'/orders/session/'+posTakeawaySession+'/visit')return send({sessionId:posTakeawaySession,kind:'takeaway',pickupToken:'P001',guestCount:1,tables:[]});
   if(path===base+'/orders/session/'+posTakeawaySession)return send({orders:order&&order.sessionId===posTakeawaySession?[order]:[],offset:0,limit:50,hasMore:false});
   if(path===base+'/orders/active-bills/open-by-phone')return send({match:null});
   if(path.startsWith(base+'/orders/coupons/'))return send({detail:'Coupon code was not found for this outlet.'},404);
   if(path===base+'/menu/categories')return send([category]);
   if(path===base+'/menu/items')return send([dish]);
   if(path===base+'/orders/effective-prices')return send(prices);
   if(path===base+'/orders/session/'+session)return send({orders:order&&order.sessionId===session?[order]:[],offset:0,limit:50,hasMore:false,billingMode:sessionBilling?'session':null});
   if(order&&path===base+'/orders/'+order.id)return send(details());
   if(order&&path===base+'/orders/'+order.id+'/events')return send({events,offset:0,limit:50,hasMore:false});
  }
  const opensTable=path===base+'/dining/tables/'+table.tableId+'/rounds';
  if(method==='POST'&&(opensTable||path===base+'/dining/sessions/'+session+'/rounds')){
   if(opensTable)Object.assign(table,{status:'occupied',sessionId:session,guestCount:1});
   const body=route.request().postDataJSON();
   dispatchAttempts.push(body);
   if(loseDispatch){loseDispatch=false;await route.abort();return true;}
   if(order&&order.id===body.roundId)return send({replayed:true,ticket:ticketBody()});
   if(!body.roundId||!Array.isArray(body.lines)||!body.lines.length)return send({detail:'Invalid round',code:'invalid_round'},409);
   order={id:body.roundId,sessionId:session,status:'confirmed',currency:'INR',version:2};
   items=body.lines.map(line=>{
    const unit=custom&&line.variantId?175:dish.basePrice;
    const extra=custom&&line.modifierOptionIds?.includes(option.id)?25:custom&&line.modifierOptionIds?.includes(alternate.id)?15:0;
    return {id:line.lineId,menuItemId:line.menuItemId,variantId:line.variantId,itemName:dish.name,variantName:line.variantId===variant.id?'Large':null,taxCategory:'standard',unitPrice:unit+extra,quantity:line.quantity,notes:line.notes,modifiers:[],modifierOptionIds:line.modifierOptionIds||[],lineTotal:(unit+extra)*line.quantity};
   });
   ticket={id:ticketId,stationId,stationName:'Hot kitchen',status:'queued',version:0};
   mutations.push({action:'send',body,outlet:headers['x-outlet-id']});
   audit('confirmed');
   return send({replayed:false,ticket:ticketBody()});
  }
  if(method==='POST'&&path.startsWith(base+'/dining/order-items/')&&path.endsWith('/cancel')){
   const itemId=path.split('/').slice(-2)[0];
   const body=route.request().postDataJSON();
   items=items.filter(i=>i.id!==itemId);
   if(!items.length&&order)order={...order,status:'cancelled',version:order.version+1};
   mutations.push({action:'cancel-item',body,outlet:headers['x-outlet-id']});
   return send({replayed:false,ticket:ticketBody()});
  }
  if(method==='POST'&&path===base+'/orders/session-summaries'){
   const requested=route.request().postDataJSON().sessionIds?.[0]??session;
   const match=order&&order.sessionId===requested;
   return send([{sessionId:requested,currency:'INR',draftCount:match&&order.status==='draft'?1:0,confirmedCount:match&&order.status==='confirmed'?1:0,cancelledCount:match&&order.status==='cancelled'?1:0,completedCount:match&&order.status==='completed'?1:0,draftSubtotal:match&&order.status==='draft'?subtotal():0,confirmedSubtotal:match&&order.status==='confirmed'?subtotal():0}]);
  }
  if(method==='POST'&&path===base+'/orders/takeaway'){
   if(!permissions.includes('orders:create'))return send({detail:'Forbidden'},403);
   const body=route.request().postDataJSON();
   posTakeaway={operationId:body.operationId,sessionId:posTakeawaySession,pickupToken:'P001'};
   mutations.push({action:'takeaway',body,outlet:headers['x-outlet-id']});
   return send(posTakeaway,200);
  }
  if(method==='POST'&&path===base+'/orders'){
   const body=route.request().postDataJSON();
   createAttempts.push(body.orderId);
   const visit=body.sessionId===posTakeawaySession?posTakeawaySession:session;
   if(order&&order.id===body.orderId&&body.sessionId===visit)return send(order,200);
   if(order||(body.sessionId!==session&&body.sessionId!==posTakeawaySession)||!body.orderId)return send({detail:'Invalid create'},409);
   order={id:body.orderId,sessionId:visit,status:'draft',currency:'INR',version:0};
   audit('created');mutations.push({action:'create',body,outlet:headers['x-outlet-id']});if(loseCreate){loseCreate=false;await route.abort();return true;}return send(order,201);
  }
  if(order&&method==='POST'&&['confirm','cancel'].some(a=>path===base+'/orders/'+order.id+'/'+a)){
   const action=path.split('/').pop(),body=route.request().postDataJSON();
   if(order.status!=='draft'||body.version!==order.version||(action==='confirm'&&!items.length)||(action==='cancel'&&!body.reason?.trim()))return send({detail:'Invalid lifecycle transition'},409);
   order={...order,status:action==='confirm'?'confirmed':'cancelled',version:order.version+1};
   audit(order.status,action==='cancel'?body.reason:null);
   mutations.push({action,body,outlet:headers['x-outlet-id']});
   return send(action==='confirm'?details():order);
  }
  if(!order||!path.startsWith(base+'/orders/'+order.id+'/items'))return false;
  const body=method==='DELETE'?{version:Number(url.searchParams.get('version'))}:route.request().postDataJSON();
  if(order.status!=='draft'||body.version!==order.version)return send({detail:'Stale version'},409);
  if(conflict&&method==='PUT'&&items.length){
   conflict=false;order={...order,version:order.version+1};audit('edited');
   return send({detail:'Stale version'},409);
  }
  const itemId=path.split('/').pop();
  let action;
  if(method==='POST'&&path.endsWith('/items')&&body.menuItemId===dish.id){
   action='add';if(custom){const line=customized(body.itemId,body);if(!line)return send({detail:'Invalid selections'},409);items.push(line);}else items.push({id:body.itemId,menuItemId:dish.id,variantId:null,itemName:dish.name,variantName:null,taxCategory:'standard',unitPrice:dish.basePrice,quantity:body.quantity,notes:body.notes,modifiers:[],lineTotal:dish.basePrice*body.quantity});
  }else if(method==='PUT'&&path.endsWith('/customization')&&custom){
   const id=path.split('/').at(-2),line=customized(id,body);
   if(!line||!items.some(i=>i.id===id))return send({detail:'Invalid customization'},409);
   action='customize';items=items.map(i=>i.id===id?line:i);
  }else if(method==='PUT'&&items.some(i=>i.id===itemId)){
   action='update';items=items.map(i=>i.id===itemId?{...i,quantity:body.quantity,notes:body.notes,lineTotal:i.unitPrice*body.quantity}:i);
  }else if(method==='DELETE'&&items.some(i=>i.id===itemId)){action='remove';items=items.filter(i=>i.id!==itemId);}
  else return send({detail:'Invalid item action'},400);
  order={...order,version:order.version+1};audit('edited');mutations.push({action,body,outlet:headers['x-outlet-id']});return send(details());
 };
 const fixture=await installOwner(context,{...staff,scopedHandler});
 const attach=async(other,staff={})=>{const peer=await installOwner(other,{...staff,scopedHandler});return peer;};
 return {...fixture,returnAttempts,creditNotes,attach,table,takeawayOpenings,takeawayCloses,deliveryOpenings,deliveryCloses,payments,closeSessionFixture:()=>{if(order?.status!=='completed')throw Error('Unresolved fixture order');Object.assign(table,{sessionId:null,status:'cleaning',guestCount:null});},session,dish,mutations,variant,option,alternate,createAttempts,freeAttempts,dispatchAttempts,kitchenActions,billAttempts,billPreviews,paymentAttempts,settlementAttempts};
}
async function openOrderWorkspace(page){
 const {expect}=require('@playwright/test');
 await page.goto('/live-tables');
 await expect(page.locator('.live-grid .live-table').filter({hasText:'T1'}).first()).toBeVisible();
 await page.goto('/ticket/session/'+session+'?outlet=30000000-0000-0000-0000-000000000001');
}
async function openPosSession(page){
 await page.goto('/ticket/session/'+session+'?outlet=30000000-0000-0000-0000-000000000001');
}
async function openTicketBill(page){
 await page.goto('/ticket/session/'+session+'?outlet=30000000-0000-0000-0000-000000000001&bill=1');
}
// The full bill window, from the address the floor uses for a printed table.
async function openFullBill(page){const u=new URL(page.url());u.searchParams.set('bill','1');await page.goto(u.href);}
module.exports={openFullBill,installOrders,openOrderWorkspace,openPosSession,openTicketBill};

