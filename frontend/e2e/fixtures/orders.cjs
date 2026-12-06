const {installOwner}=require('./owner.cjs');
const base='/api/tenants/current';
const session='50000000-0000-0000-0000-000000000002';
async function installOrders(context){
 const tenantId='10000000-0000-0000-0000-000000000001';
 const category={id:'60000000-0000-0000-0000-000000000001',tenantId,name:'Mains',isActive:true,archivedAt:null,sortOrder:0};
 const dish={id:'70000000-0000-0000-0000-000000000001',tenantId,categoryId:category.id,name:'Paneer',description:null,dietaryType:'veg',basePrice:125,isAvailable:true,archivedAt:null,outletOverrides:[],variants:[],modifierGroups:[]};
 const table={tableId:'40000000-0000-0000-0000-000000000001',areaId:'main',areaName:'Main',label:'T1',seats:4,status:'occupied',version:1,sessionId:session,guestCount:2};
 let order=null,items=[];
 const mutations=[];
 const subtotal=()=>items.reduce((sum,i)=>sum+i.lineTotal,0);
 const details=()=>({order,items,subtotal:subtotal()});
 const fixture=await installOwner(context,{scopedHandler:async({route,url,headers,respond})=>{
  const path=url.pathname,method=route.request().method();
  const send=async(data,status=200)=>{await respond(data,status);return true;};
  if(method==='GET'){
   if(path===base+'/live-tables')return send([table]);
   if(path===base+'/menu/categories')return send([category]);
   if(path===base+'/menu/items')return send([dish]);
   if(path===base+'/orders/effective-prices')return send({variants:[],options:[]});
   if(path===base+'/orders/session/'+session)return send({orders:order?[order]:[],offset:0,limit:50,hasMore:false});
   if(order&&path===base+'/orders/'+order.id)return send(details());
   if(order&&path===base+'/orders/'+order.id+'/events')return send({events:[],offset:0,limit:50,hasMore:false});
  }
  if(method==='POST'&&path===base+'/orders/session-summaries')return send([{sessionId:session,currency:'INR',draftCount:order?1:0,confirmedCount:0,cancelledCount:0,completedCount:0,draftSubtotal:subtotal(),confirmedSubtotal:0}]);
  if(method==='POST'&&path===base+'/orders'){
   const body=route.request().postDataJSON();
   if(order||body.sessionId!==session||!body.orderId)return send({detail:'Invalid create'},409);
   order={id:body.orderId,sessionId:session,status:'draft',currency:'INR',version:0};
   mutations.push({action:'create',body,outlet:headers['x-outlet-id']});return send(order,201);
  }
  if(!order||!path.startsWith(base+'/orders/'+order.id+'/items'))return false;
  const body=method==='DELETE'?{version:Number(url.searchParams.get('version'))}:route.request().postDataJSON();
  if(body.version!==order.version)return send({detail:'Stale version'},409);
  const itemId=path.split('/').pop();
  let action;
  if(method==='POST'&&path.endsWith('/items')&&body.menuItemId===dish.id){
   action='add';items.push({id:body.itemId,menuItemId:dish.id,variantId:null,itemName:dish.name,variantName:null,taxCategory:'standard',unitPrice:dish.basePrice,quantity:body.quantity,notes:body.notes,modifiers:[],lineTotal:dish.basePrice*body.quantity});
  }else if(method==='PUT'&&items.some(i=>i.id===itemId)){
   action='update';items=items.map(i=>i.id===itemId?{...i,quantity:body.quantity,notes:body.notes,lineTotal:i.unitPrice*body.quantity}:i);
  }else if(method==='DELETE'&&items.some(i=>i.id===itemId)){action='remove';items=items.filter(i=>i.id!==itemId);}
  else return send({detail:'Invalid item action'},400);
  order={...order,version:order.version+1};mutations.push({action,body,outlet:headers['x-outlet-id']});return send(details());
 }});
 return {...fixture,session,dish,mutations};
}
module.exports={installOrders};
