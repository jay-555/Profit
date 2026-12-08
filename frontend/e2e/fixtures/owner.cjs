const { expect } = require('@playwright/test');
const origin = 'http://127.0.0.1:4200';
const tenantId = '10000000-0000-0000-0000-000000000001';
const actor = '20000000-0000-0000-0000-000000000001';
const outlets = ['30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002'].map((id,i)=>({id,tenantId,name:i?'Rooftop':'Main hall',isActive:true}));
const token = 'browser-fixture-only';
async function installOwner(context, { role = 'owner', multiple = false, scopedHandler } = {}) {
  const requests = [];
  const tenants = [{tenantId,name:'Fixture Restaurant',slug:'fixture',role}];
  if (multiple) tenants.push({tenantId:'10000000-0000-0000-0000-000000000002',name:'Second Restaurant',slug:'second',role});
  await context.addInitScript(({actor,token})=>{
    const now = Math.floor(Date.now()/1000);
    // Development environment uses the placeholder project ref; no real auth token.
    localStorage.setItem('sb-your_project_ref-auth-token',JSON.stringify({
      access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:now+3600,
      user:{id:actor,aud:'authenticated',role:'authenticated',email:'owner@example.invalid',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}
    }));
  },{actor,token});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(!url.pathname.startsWith('/api/')) return route.continue();
    const headers=route.request().headers();
    requests.push({path:url.pathname,method:route.request().method(),headers});
    const respond=(json,status=200)=>route.fulfill({status,json});
    if(headers.authorization!=='Bearer '+token) return respond({detail:'Missing fixture token'},401);
    if(scopedHandler && headers['x-tenant-id']===tenantId && outlets.some(o=>o.id===headers['x-outlet-id'])) {
      const handled=await scopedHandler({route,url,headers,respond});
      if(handled) return;
    }
    if(route.request().method()!=='GET') return respond({detail:'Unexpected fixture mutation'},405);
    if(url.pathname==='/api/tenants') return respond(tenants);
    if(url.pathname==='/api/admin/restaurants/access') return respond({isPlatformAdmin:false});
    if(headers['x-tenant-id']!==tenantId) return respond({detail:'Invalid fixture tenant'},403);
    if(url.pathname==='/api/tenants/current/setup') return respond({tradingName:'Fixture Restaurant',outletName:'Main hall',currency:'INR',timezone:'Asia/Kolkata',city:'Jaipur',closures:[],isComplete:true});
    if(url.pathname==='/api/tenants/current/outlet-context/available') return respond(outlets);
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
