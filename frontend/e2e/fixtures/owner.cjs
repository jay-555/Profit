const { expect } = require('@playwright/test');
const origin = process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://127.0.0.1:4200';
const tenantId = '10000000-0000-0000-0000-000000000001';
const actor = '20000000-0000-0000-0000-000000000001';
const outlets = ['30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002'].map((id,i)=>({id,tenantId,name:i?'Rooftop':'Main hall',isActive:true}));

// Simulate the API's effective permission contract, rather than relying on client fallback.
const ownerPermissions = ['tenant:read','tenant:manage','members:read','members:manage','roles:read','roles:manage','tables:read','tables:manage','orders:read','orders:create','orders:update','orders:cancel','orders:open_item','kot:read','kot:create','kot:update_status','billing:read','billing:checkout','billing:settle','payments:collect','properties:read','properties:manage','bookings:read','bookings:manage','guests:read','guests:manage','reports:read','menu:read','menu:manage','menu:toggle_availability','inventory:read','inventory:manage'];
const viewerPermissions = ['tenant:read','properties:read','bookings:read','guests:read','reports:read','menu:read','inventory:read'];
async function installOwner(context, { role = 'owner', actorId = actor, preselect = true, multiple = false, scopedHandler, tenantHandler, recipientHandler, permissions: explicitPermissions, noOutlets = false } = {}) {
  const requests = [];
  const token = actorId === actor ? 'browser-fixture-only' : 'browser-fixture-only-'+actorId;
  if (!['owner','viewer','cashier_demo'].includes(role) && !(explicitPermissions && ['waiter','manager','cashier','kitchen_staff'].includes(role))) throw new Error('Unsupported browser fixture role: '+role);
  const permissions = explicitPermissions ?? (role === 'owner' ? ownerPermissions : viewerPermissions);
  const tenants = [{tenantId,name:'Fixture Restaurant',slug:'fixture',role,permissions}];
  if (multiple) tenants.push({tenantId:'10000000-0000-0000-0000-000000000002',name:'Second Restaurant',slug:'second',role,permissions});
  await context.addInitScript(({actor,token,role,initialOutlet,tenantId})=>{
    const outletKey='hos_outlet_'+actor+'_'+tenantId;
    if(initialOutlet && !localStorage.getItem(outletKey)) localStorage.setItem(outletKey,initialOutlet);
    const now = Math.floor(Date.now()/1000);
    // Dedicated browserFixture environment uses the placeholder project ref; no real auth token.
    localStorage.setItem('sb-your_project_ref-auth-token',JSON.stringify({
      access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:now+3600,
      user:{id:actor,aud:'authenticated',role:'authenticated',email:role+'@example.invalid',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}
    }));
  },{actor:actorId,token,role,tenantId,initialOutlet:preselect&&!noOutlets?outlets[0].id:null});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(!url.pathname.startsWith('/api/')) return route.continue();
    const headers=route.request().headers();
    requests.push({path:url.pathname,method:route.request().method(),headers});
    const respond=(json,status=200)=>route.fulfill({status,json});
    if(headers.authorization!=='Bearer '+token) return respond({detail:'Missing fixture token'},401);
    if(recipientHandler && url.pathname.startsWith('/api/staff/invitations/')) {
      const handled=await recipientHandler({route,url,headers,respond});
      if(handled) return;
    }
    if(tenantHandler && headers['x-tenant-id']===tenantId) {
      const handled=await tenantHandler({route,url,headers,respond});
      if(handled) return;
    }
    if(scopedHandler && headers['x-tenant-id']===tenantId && outlets.some(o=>o.id===headers['x-outlet-id'])) {
      const handled=await scopedHandler({route,url,headers,respond,actorId,permissions});
      if(handled) return;
    }
    if(route.request().method()!=='GET') return respond({detail:'Unexpected fixture mutation'},405);
    if(url.pathname==='/api/tenants') return respond(tenants);
    if(url.pathname==='/api/admin/restaurants/access') return respond({isPlatformAdmin:false});
    if(headers['x-tenant-id']!==tenantId) return respond({detail:'Invalid fixture tenant'},403);
    if(url.pathname==='/api/tenants/current/setup') return respond({tradingName:'Fixture Restaurant',outletName:'Main hall',currency:'INR',timezone:'Asia/Kolkata',city:'Jaipur',closures:[],isComplete:true});
    if(url.pathname==='/api/tenants/current/outlet-context/available') return respond(noOutlets ? [] : outlets);
    if(url.pathname==='/api/tenants/current/outlet-context') {
      const selected=outlets.find(o=>o.id===headers['x-outlet-id']);
      return selected?respond(selected):respond({detail:'Invalid fixture outlet'},403);
    }
    // Other dashboard readiness calls deliberately remain unavailable.
    return respond({detail:'Endpoint not implemented in browser fixture'},503);
  });
  return {requests,outlets,tenantId};
}
module.exports={installOwner};

