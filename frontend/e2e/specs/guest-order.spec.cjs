const { test, expect } = require('@playwright/test');
const { installOwner } = require('../fixtures/owner.cjs');
const token='abcdefghijklmnopqrstuv';
const item=(id,name,price,extra={})=>({id,name,description:null,dietaryType:'veg',isBestseller:false,price,variants:[],groups:[],...extra});
const menu=()=>({restaurantName:'Fixture Restaurant',outletName:'Main hall',tableLabel:'7',currency:'INR',orderingNote:null,categories:[
 {id:'c1',name:'Mains',items:[
  item('dal','Dal Makhani',240,{description:'Slow cooked black lentils',isBestseller:true}),
  item('pizza','Garden Pizza',0,{variants:[{id:'s',name:'Small',price:150},{id:'l',name:'Large',price:250}],
   groups:[{id:'g',name:'Crust',minSelections:1,maxSelections:1,options:[{id:'thin',name:'Thin',price:0,dietaryType:'veg'},{id:'thick',name:'Thick',price:30,dietaryType:'veg'}]}]}),
  item('fish','Fish Curry',360,{dietaryType:'non_veg'})]},
 {id:'c2',name:'Drinks',items:[item('tea','Masala Tea',40)]}]});

async function install(context,state){
 // Registered after the staff fixture, so guest calls are answered here first.
 await context.route('**/api/public/qr/**',async route=>{
  const request=route.request(), path=new URL(request.url()).pathname;
  state.requests.push({path,method:request.method(),headers:request.headers()});
  if(!path.includes(token)) return route.fulfill({status:404,json:{detail:'This code is not taking orders. Please ask a staff member.'}});
  if(path.endsWith('/menu')) return route.fulfill({json:state.menu});
  if(request.method()==='POST'){
   if(state.refuse){const detail=state.refuse;state.refuse=null;return route.fulfill({status:409,json:{detail}});}
   const body=request.postDataJSON();
   state.sent.push(body);
   state.orders.unshift({id:body.requestId,status:'waiting',subtotal:body.expectedSubtotal,createdAt:new Date().toISOString(),declineReason:null,
    lines:body.lines.map(l=>({itemName:l.menuItemId,variantName:null,optionNames:[],quantity:l.quantity,notes:l.notes,unitPrice:0}))});
   return route.fulfill({status:201,json:state.orders[0]});
  }
  return route.fulfill({json:state.orders});
 });
}
const start=()=>({menu:menu(),orders:[],sent:[],requests:[],refuse:null});

test.use({viewport:{width:390,height:844}});

test('guest scans a table code, orders without signing in and sees staff accept',async({context,page})=>{
 const state=start();
 await context.route('**/*',route=>{const url=new URL(route.request().url());return ['127.0.0.1','localhost'].includes(url.hostname)?route.continue():route.abort();});
 await install(context,state);
 await page.clock.install();
 await page.goto('/q/'+token);
 await expect(page.getByRole('heading',{name:'Fixture Restaurant'})).toBeVisible();
 await expect(page.getByText('Table 7')).toBeVisible();
 await expect(page).toHaveTitle('Fixture Restaurant menu');

 await page.getByLabel('Veg only').check();
 await expect(page.getByRole('button',{name:'Add Fish Curry'})).toHaveCount(0);
 await page.getByRole('button',{name:'Add Dal Makhani'}).click();
 await page.getByRole('button',{name:'Add Garden Pizza'}).click();
 const dish=page.getByRole('dialog',{name:'Garden Pizza'});
 await expect(dish.getByRole('button',{name:/^Add/})).toBeDisabled();
 await dish.getByLabel('Large').check();
 await dish.getByLabel('Thick').check();
 await dish.getByRole('button',{name:/^Add/}).click();

 // The order survives a refresh.
 await page.reload();
 await page.getByRole('button',{name:/2 items/}).click();
 const cart=page.getByRole('dialog',{name:'Your order'});
 await cart.getByRole('button',{name:'One more Dal Makhani'}).click();
 await cart.getByLabel('Note for Dal Makhani').fill('Less spicy');
 await cart.getByRole('button',{name:'Send order'}).click();
 await expect(page.getByText('Waiting for staff to accept it.')).toBeVisible();
 expect(state.sent).toHaveLength(1);
 expect(state.sent[0].expectedSubtotal).toBe(760);
 expect(state.sent[0].lines).toEqual([
  {menuItemId:'dal',variantId:null,modifierOptionIds:[],quantity:2,notes:'Less spicy'},
  {menuItemId:'pizza',variantId:'l',modifierOptionIds:['thick'],quantity:1,notes:null}]);

 state.orders[0].status='accepted';
 await page.clock.fastForward(10_000);
 await expect(page.getByText('Accepted. The kitchen has your order.')).toBeVisible();
});

test('a changed menu asks the guest to check the order again',async({context,page})=>{
 const state=start();
 await install(context,state);
 await page.goto('/q/'+token);
 await page.getByRole('button',{name:'Add Dal Makhani'}).click();
 await page.getByRole('button',{name:/1 item/}).click();
 state.refuse='The menu or a price has changed. Check your order and send it again.';
 state.menu.categories[0].items[0].price=260;
 const cart=page.getByRole('dialog',{name:'Your order'});
 await cart.getByRole('button',{name:'Send order'}).click();
 await expect(cart.getByRole('alert')).toContainText('price has changed');
 await cart.getByRole('button',{name:'Send order'}).click();
 await expect(page.getByText('Waiting for staff to accept it.')).toBeVisible();
 expect(state.sent[0].expectedSubtotal).toBe(260);
});

test('a signed-in owner opening a guest link sends no staff details, and an unknown code is explained',async({context,page})=>{
 const state=start();
 await installOwner(context);
 await install(context,state);
 await page.goto('/q/'+token);
 await expect(page.getByText('Table 7')).toBeVisible();
 for(const {headers} of state.requests){expect(headers.authorization).toBeUndefined();expect(headers['x-tenant-id']).toBeUndefined();}
 await page.goto('/q/ABCDEFGHIJKLMNOPQRSTUV');
 await expect(page.getByRole('alert')).toContainText('This code is not taking orders.');
});
