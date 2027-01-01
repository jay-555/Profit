const { test, expect } = require('@playwright/test');
const { installOwner } = require('../fixtures/owner.cjs');
const tables=['1','2','3','4','5','6','7'].map((label,i)=>({id:'5000000'+i+'-0000-0000-0000-000000000001',label,seats:4}));

async function install(context,options={}){
 const state={enabled:false,codes:[],writes:[]};
 const code=(tableId,n)=>({tableId,token:(n+'abcdefghijklmnopqrstuv').slice(0,22),createdAt:'2026-12-25T10:00:00Z'});
 await installOwner(context,{...options,scopedHandler:async({route,url,respond})=>{
  const method=route.request().method(), path=url.pathname.replace('/api/tenants/current/dining','');
  if(url.pathname===path) return false;
  const reply=()=>respond({available:true,enabled:state.enabled,codes:state.codes});
  if(path===''&&method==='GET'){await respond({areas:[{id:'area-1',name:'Ground Floor',tables}]});return true;}
  if(path==='/qr'&&method==='PUT') state.enabled=route.request().postDataJSON().enabled;
  else if(path==='/qr/codes'&&method==='POST') state.codes=tables.map((t,i)=>state.codes.find(c=>c.tableId===t.id)??code(t.id,'A'+i));
  else if(/^\/qr\/tables\/.+\/replace$/.test(path)&&method==='POST'){const id=path.split('/')[3];state.codes=state.codes.map(c=>c.tableId===id?code(id,'NEW'):c);}
  else if(path!=='/qr') return false;
  if(method!=='GET') state.writes.push(method+' '+path);
  await reply();return true;
 }});
 return state;
}

test('owner turns on QR ordering, views, replaces and prints table codes',async({context,page})=>{
 const state=await install(context);
 await page.addInitScript(()=>{window.print=()=>{};});
 await page.goto('/setup/tables');
 const toggle=page.getByLabel('Let guests order from QR codes at this outlet');
 await expect(toggle).not.toBeChecked();
 await toggle.click();
 await expect(toggle).toBeChecked();

 await page.getByLabel('Actions for table 2').click();
 await page.getByRole('button',{name:'QR code',exact:true}).locator('visible=true').click();
 const dialog=page.getByRole('dialog',{name:'Table 2'});
 await expect(dialog.getByRole('img',{name:'QR code for table 2'})).toBeVisible();
 await expect(dialog).toContainText('/q/A1');
 await dialog.getByRole('button',{name:'Replace code'}).click();
 await page.getByRole('dialog',{name:'Replace the code for table 2?'}).getByRole('button',{name:'Replace code'}).click();
 await expect(dialog).toContainText('/q/NEW');
 await dialog.getByRole('button',{name:'Close'}).click();

 await page.getByRole('button',{name:'Print QR codes'}).click();
 const sheet=page.frameLocator('iframe');
 await expect(sheet.getByRole('heading')).toHaveCount(tables.length);
 await expect(sheet.getByRole('img',{name:'QR code for table 7'})).toBeAttached();
 expect(state.writes).toEqual(['PUT /qr','POST /qr/codes','POST /qr/tables/'+tables[1].id+'/replace']);
});

test('a cashier cannot open Table Setup',async({context,page})=>{
 await install(context,{role:'cashier',permissions:['tenant:read','tables:read','menu:read','orders:read']});
 await page.goto('/setup/tables');
 await expect(page).toHaveURL(/unauthorized/);
});
