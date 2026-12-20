const {test,expect}=require('@playwright/test');
const {installOwner}=require('../fixtures/owner.cjs');
const root='/api/tenants/current/members/invitations';
const id='40000000-0000-4000-8000-000000000001';
const roleId='50000000-0000-4000-8000-000000000001';
async function setup(context,{enabled=true,delivery=false,lost=false,wrongRecipient=false}={}){
 const creates=[],actions=[],accepts=[];let row=null;
 const fixture=await installOwner(context,{
  tenantHandler:async({route,url,respond})=>{
   const method=route.request().method();
   if(url.pathname==='/api/tenants/current/members'&&method==='GET'){await respond([]);return true;}
   if(url.pathname==='/api/tenants/current/members/assignable-roles'){await respond([{id:'staff',label:'Staff'}]);return true;}
   if(url.pathname===root+'/options'){await respond({intentEnabled:enabled,deliveryEnabled:delivery,roles:enabled?[{id:roleId,key:'staff',label:'Staff'}]:[]});return true;}
   if(url.pathname===root&&method==='GET'){await respond(row?[row]:[]);return true;}
   if(url.pathname===root&&method==='POST'){
    const body=route.request().postDataJSON();creates.push(body);
    row={id,email:body.email,fullName:body.fullName,role:'staff',state:'pending',deliveryState:'pending',version:0,expiresAt:'2099-01-01T00:00:00Z'};
    if(lost&&creates.length===1){await route.abort('failed');return true;}
    await respond(row,201);return true;
   }
   if(url.pathname===root+'/'+id+'/send'){
    actions.push(route.request().postDataJSON());
    row={...row,state:'invited',deliveryState:'sent',version:2};
    await respond(row);return true;
   }
   if(url.pathname===root+'/'+id+'/cancel'){
    actions.push(route.request().postDataJSON());row={...row,state:'cancelled',version:1};await respond(row);return true;
   }
   if(url.pathname===root+'/'+id+'/history'){await respond([{id:1,action:'employee.invitation_cancel',createdAt:'2026-12-09T00:00:00Z'}]);return true;}
   if(url.pathname==='/api/staff-pin/roles'){await respond([{id:'waiter',label:'Waiter'}]);return true;}
   if(url.pathname==='/api/staff-pin'&&method==='GET'){await respond([]);return true;}
   return false;
  },
  recipientHandler:async({route,url,headers,respond})=>{
   expect(headers['x-tenant-id']).toBeUndefined();
   if(wrongRecipient){await respond({detail:'Invitation is unavailable.'},404);return true;}
   if(url.pathname==='/api/staff/invitations/'+id){await respond({id,restaurant:'Fixture Restaurant',role:'staff',state:'invited',version:2,expiresAt:'2099-01-01T00:00:00Z',passwordSetupRequired:false});return true;}
   if(url.pathname==='/api/staff/invitations/'+id+'/accept'){
    accepts.push(route.request().postDataJSON());await respond({tenantId:fixture.tenantId,memberId:'60000000-0000-4000-8000-000000000001'});return true;
   }
   return false;
  }
 });
 return {...fixture,creates,actions,accepts};
}
async function form(page,button="Save draft"){
 await page.goto('/members');
 await page.getByRole('button',{name:'Invitations',exact:true}).click();
 const section=page.getByRole('region',{name:'Invite a teammate'});
 await section.getByRole('button',{name:'+ Invite employee',exact:true}).click();
 const f=section.getByRole('form',{name:'Add employee'});
 await expect(f.getByRole('button',{name:button})).toBeDisabled();
 await f.getByLabel('Full name').fill('Test Employee');
 await f.getByLabel('Email address').fill('employee@example.invalid');
 await f.getByLabel('Mobile number (optional)').fill('+919876543210');
 await f.getByLabel('Employee role').selectOption(roleId);
 await f.getByLabel('Main hall').check();
 return {section,f};
}
test('invite submits once and sends the saved version',async({context,page})=>{
 const data=await setup(context,{delivery:true});
 const {section,f}=await form(page,'Send invitation');
 await f.getByRole('button',{name:'Send invitation'}).click();
 await expect(section.getByRole('status')).toContainText('Invitation sent to employee@example.invalid');
 expect(data.creates).toHaveLength(1);
 expect(data.actions).toEqual([{version:0}]);
});
test('employee registration creates pending intent and cancels with audit history',async({context,page})=>{
 const data=await setup(context);
 const {section,f}=await form(page);
 await f.getByRole('button',{name:'Save draft'}).click();
 await expect(section).toContainText('Invitation saved. Check delivery in invitation history.');
 expect(data.creates).toHaveLength(1);
 expect(data.creates[0]).toMatchObject({fullName:'Test Employee',email:'employee@example.invalid',mobileNumber:'+919876543210',roleId,outletIds:[data.outlets[0].id]});
 expect(data.creates[0].operationId).toMatch(/^[0-9a-f-]{36}$/i);
 await expect(section.getByRole('button',{name:'Send invitation',exact:true})).toHaveCount(0);
 await section.locator('summary').click();
 await section.getByRole('button',{name:'Cancel invitation'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Yes, cancel it'}).click();
 await expect(section.locator('article')).toContainText('cancelled');
 expect(data.actions).toEqual([{version:0}]);
 await section.getByRole('button',{name:'Invitation history'}).click();
 await expect(section.locator('[aria-label="Invitation history"]')).toContainText('employee.invitation_cancel');
});
test('ambiguous employee creation retries identical operation on mobile',async({context,page})=>{
 await page.setViewportSize({width:390,height:844});
 const data=await setup(context,{lost:true});
 const {section,f}=await form(page);
 await f.getByRole('button',{name:'Save draft'}).click();
 await expect(f.getByRole('button',{name:'Retry same invitation'})).toBeEnabled();
 await expect(f.getByLabel('Email address')).toBeDisabled();
 const layout=await f.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
 expect(layout.scroll).toBeLessThanOrEqual(layout.width+2);
 await f.getByRole('button',{name:'Retry same invitation'}).click();
 await expect(section).toContainText('Invitation saved. Check delivery in invitation history.');
 expect(data.creates).toHaveLength(2);
 expect(data.creates[1]).toEqual(data.creates[0]);
});
test('disabled employee registration preserves existing account flow',async({context,page})=>{
 const data=await setup(context,{enabled:false});
 await page.goto('/members');
 await page.getByRole('button',{name:'Invitations',exact:true}).click();
 await expect(page.getByText('Employee invitations are not enabled.',{exact:false})).toBeVisible();
 await expect(page.getByRole('button',{name:'+ Invite employee',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Existing account',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Link an existing account'})).toBeVisible();
 expect(data.creates).toHaveLength(0);
});
test('recipient reviews and explicitly accepts without tenant header',async({context,page})=>{
 const data=await setup(context);
 await page.goto('/staff/accept-invitation?invitationId='+id);
 await expect(page.getByRole('heading',{name:'Fixture Restaurant',exact:true})).toBeVisible();
 expect(data.accepts).toHaveLength(0);
 await page.getByRole('button',{name:'Accept invitation',exact:true}).click();
 await expect.poll(()=>data.accepts.length).toBe(1);
 expect(data.accepts).toEqual([{version:2}]);
 await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible();
});
test('register new member creates a PIN account and shows the setup code',async({context,page})=>{
 const created=[];
 await installOwner(context,{
  tenantHandler:async({route,url,respond})=>{
   const method=route.request().method();
   if(url.pathname==='/api/tenants/current/members'&&method==='GET'){await respond([]);return true;}
   if(url.pathname==='/api/tenants/current/members/assignable-roles'){await respond([{id:'waiter',label:'Waiter'},{id:'owner',label:'Owner'}]);return true;}
   if(url.pathname==='/api/tenants/current/members/invitations/options'){await respond({intentEnabled:false,deliveryEnabled:false,roles:[]});return true;}
   if(url.pathname==='/api/staff-pin/roles'){await respond([{id:'waiter',label:'Waiter'}]);return true;}
   if(url.pathname==='/api/staff-pin'&&method==='GET'){await respond(created);return true;}
   if(url.pathname==='/api/staff-pin'&&method==='POST'){
    const body=route.request().postDataJSON();
    created.push({memberId:'60000000-0000-4000-8000-000000000001',employeeId:'EMP0123456789',name:body.name,role:body.role,active:true,temporary:true,email:body.email});
    await respond({employeeId:'EMP0123456789',setupCode:'ABCD1234ABCD1234'});
    return true;
   }
   return false;
  }
 });
 await page.goto('/members');
 await page.getByRole('button',{name:'Register New Member',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Register new member'});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('button',{name:'Create PIN account'})).toBeDisabled();
 await dialog.getByLabel('Full name').fill('Asha');
 await dialog.getByLabel('Role').selectOption('waiter');
 await dialog.getByLabel('Outlet').selectOption({label:'Main hall'});
 await dialog.getByLabel('Temporary PIN · 6 digits').fill('123456');
 await dialog.getByRole('button',{name:'Create PIN account'}).click();
 await expect(dialog).toContainText('EMP0123456789');
 await expect(dialog).toContainText('ABCD1234ABCD1234');
 await dialog.getByRole('button',{name:'Done and hide code'}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByRole('button',{name:'Staff PIN',exact:true}).click();
 await expect(page.getByText('Asha · EMP0123456789')).toBeVisible();
 await expect(page.getByText('Awaiting first sign-in')).toBeVisible();
});
test('register user creates a PIN account and shows the setup code',async({context,page})=>{
 const created=[];
 await installOwner(context,{
  tenantHandler:async({route,url,respond})=>{
   const method=route.request().method();
   if(url.pathname==='/api/tenants/current/members'&&method==='GET'){await respond([]);return true;}
   if(url.pathname==='/api/tenants/current/members/assignable-roles'){await respond([{id:'waiter',label:'Waiter'},{id:'owner',label:'Owner'}]);return true;}
   if(url.pathname==='/api/tenants/current/members/invitations/options'){await respond({intentEnabled:false,deliveryEnabled:false,roles:[]});return true;}
   if(url.pathname==='/api/staff-pin'&&method==='GET'){await respond(created);return true;}
   if(url.pathname==='/api/staff-pin'&&method==='POST'){
    const body=route.request().postDataJSON();
    created.push({memberId:'60000000-0000-4000-8000-000000000001',employeeId:'EMP0123456789',name:body.name,role:body.role,active:true,temporary:true,email:body.email});
    await respond({employeeId:'EMP0123456789',setupCode:'ABCD1234ABCD1234'});
    return true;
   }
   return false;
  }
 });
 await page.goto('/members');
 await page.getByRole('button',{name:'Register user',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Register user'});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('button',{name:'Create PIN account'})).toBeDisabled();
 await dialog.getByLabel('Full name').fill('Asha');
 await dialog.getByLabel('Role').selectOption('waiter');
 await dialog.getByLabel('Outlet').selectOption({label:'Main hall'});
 await dialog.getByLabel('Temporary PIN · 6 digits').fill('123456');
 await dialog.getByRole('button',{name:'Create PIN account'}).click();
 await expect(dialog).toContainText('EMP0123456789');
 await expect(dialog).toContainText('ABCD1234ABCD1234');
 await dialog.getByRole('button',{name:'Done and hide code'}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByRole('button',{name:'Staff PIN',exact:true}).click();
 await expect(page.getByText('Asha · EMP0123456789')).toBeVisible();
 await expect(page.getByText('Awaiting first sign-in')).toBeVisible();
});
test('wrong recipient cannot accept invitation',async({context,page})=>{
 const data=await setup(context,{wrongRecipient:true});
 await page.goto('/staff/accept-invitation?invitationId='+id);
 await expect(page.getByRole('alert')).toContainText('Invitation is unavailable.');
 await expect(page.getByRole('button',{name:'Accept invitation',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Use another account'})).toBeVisible();
 expect(data.accepts).toHaveLength(0);
});
