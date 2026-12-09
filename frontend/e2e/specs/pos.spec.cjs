const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const base='/api/tenants/current/live-tables';
const ids=['40000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000003'];
const session='50000000-0000-0000-0000-000000000001';
async function installDining(context,options={}){
 const rows=ids.map((tableId,i)=>({tableId,areaId:'main',areaName:'Main',label:'T'+(i+1),seats:4,status:i===2?'cleaning':i===1||options.available?'available':'occupied',version:1,sessionId:i===0&&!options.available?session:null,guestCount:i===0&&!options.available?2:null}));
 if(!options.available){rows[1].status='occupied';rows[1].sessionId='50000000-0000-0000-0000-000000000002';rows[1].guestCount=2;}
 const mutations=[];
 const fixture=await installOwner(context,{...options,scopedHandler:async({route,url,headers,respond})=>{
   if(url.pathname===base&&route.request().method()==='GET'){await respond(headers['x-outlet-id'].endsWith('001')?rows:[]);return true;}
   if(url.pathname===base+'/customers/lookup'&&route.request().method()==='POST'){mutations.push({action:'lookup',body:route.request().postDataJSON()});await respond({customer:{name:'Demo guest'}});return true;}
   if(url.pathname===base+'/'+ids[0]+'/open'&&route.request().method()==='POST'){
     const body=route.request().postDataJSON();mutations.push({action:'open',body});
     if(rows[0].status!=='available'||body.version!==rows[0].version){await respond({detail:'Conflict'},409);return true;}
     Object.assign(rows[0],{status:'occupied',sessionId:session,guestCount:body.guestCount,version:2});await route.fulfill({status:204});return true;
   }
   if(url.pathname===base+'/sessions/'+session+'/customer'&&route.request().method()==='PUT'){mutations.push({action:'attach',body:route.request().postDataJSON()});await route.fulfill({status:204});return true;}
   return false;
 }});
 return {...fixture,mutations};
}
test('owner can customize and hold a sample order without business writes',async({context,page})=>{
 const f=await installDining(context);
 await page.setViewportSize({width:1440,height:900});
 await page.goto('/');
 await page.getByRole('link',{name:'POS',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Point of Sale'})).toBeVisible();
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await page.getByRole('button',{name:'Main course',exact:true}).click();
 await page.getByLabel('Search menu').fill('paneer');
 await page.getByRole('button',{name:'Add Paneer Butter Masala'}).click();
 await page.getByLabel('Size').selectOption('1');
 await page.getByLabel(/Extra paneer/).check();
 await page.getByRole('button',{name:'Add customized item'}).click();
 await expect(page.getByTestId('pos-subtotal')).toContainText('380.00');
 await page.getByRole('button',{name:'Increase Paneer Butter Masala'}).click();
 await expect(page.getByTestId('pos-subtotal')).toContainText('760.00');
 await page.getByRole('button',{name:'Hold sample'}).click();
 await expect(page.getByRole('button',{name:'Increase Paneer Butter Masala'})).toBeDisabled();
 await page.getByRole('button',{name:'Resume sample'}).click();
 await page.getByRole('button',{name:'Simulate KOT'}).click();
 await expect(page.getByText(/No KOT was sent/)).toBeVisible();
 await expect(page.getByRole('button',{name:/Checkout \/ Payment/})).toBeDisabled();
 expect(f.requests.filter(r=>r.method!=='GET')).toEqual([]);
});
test('permitted custom role can use POS on mobile',async({context,page})=>{
 const f=await installDining(context,{role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.setViewportSize({width:360,height:800});
 await page.goto('/pos');
 await expect(page.getByRole('heading',{name:'Point of Sale'})).toBeVisible();
 await page.getByLabel('Dining table').selectOption(ids[1]);
 await page.getByRole('button',{name:'Add Dal Makhani'}).click();
 await page.getByRole('button',{name:/View cart/}).click();
 await expect(page.getByRole('complementary',{name:'Sample order'})).toBeVisible();
 await expect(page.getByTestId('pos-subtotal')).toContainText('190.00');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
 await page.getByRole('button',{name:'Close cart'}).click();
 await expect(page.getByRole('complementary',{name:'Sample order'})).toBeHidden();
 expect(f.requests.filter(r=>r.method!=='GET')).toEqual([]);
});
test('viewer is denied direct POS access',async({context,page})=>{
 await installOwner(context,{role:'viewer'});
 await page.goto('/pos');
 await expect(page).toHaveURL(/\/unauthorized$/);
});
test('POS handles missing outlet',async({context,page})=>{
 await installOwner(context,{noOutlets:true});
 await page.goto('/pos');
 await expect(page.getByRole('heading',{name:'Select an outlet'})).toBeVisible();
 await expect(page.getByLabel('Dining table')).toHaveCount(0);
});

test('POS opens a real scoped session and attaches customer without creating orders',async({context,page})=>{
 const f=await installDining(context,{available:true});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await page.getByLabel('Number of guests').fill('5');
 await expect(page.getByRole('button',{name:'Open dining session'})).toBeDisabled();
 await page.getByLabel('Number of guests').fill('2');
 await page.getByLabel('Phone number').fill('9999999999');
 await page.getByRole('button',{name:'Find customer'}).click();
 await page.getByRole('button',{name:'Use customer details'}).click();
 await page.getByRole('button',{name:'Open dining session'}).click();
 await expect(page.getByRole('link',{name:'Open existing order workspace'})).toHaveAttribute('href',new RegExp('/orders/session/'+session));
 await page.getByLabel('Phone number').fill('8888888888');
 await page.getByRole('button',{name:'Find customer'}).click();
 await page.getByRole('button',{name:'Attach customer'}).click();
 await expect(page.getByText('Customer attached to this session.')).toBeVisible();
 expect(f.mutations.map(m=>m.action)).toEqual(['lookup','open','lookup','attach']);
 expect(f.mutations[1].body).toEqual({version:1,guestCount:2,customer:{phone:'9999999999',name:'Demo guest'}});
 expect(f.requests.filter(r=>r.method!=='GET').every(r=>r.path.startsWith(base))).toBeTruthy();
});
test('POS read-only role cannot open dining or attach customers',async({context,page})=>{
 const f=await installDining(context,{available:true,role:'cashier_demo',permissions:['tenant:read','tables:read','orders:read','menu:read']});
 await page.goto('/pos');
 await page.getByLabel('Dining table').selectOption(ids[0]);
 await expect(page.getByText('Opening this table requires table management permission.')).toBeVisible();
 await expect(page.getByRole('button',{name:'Open dining session'})).toHaveCount(0);
 await expect(page.getByLabel('Phone number')).toHaveCount(0);
 expect(f.mutations).toEqual([]);
});
