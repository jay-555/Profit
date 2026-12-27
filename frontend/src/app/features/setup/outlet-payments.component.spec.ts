import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting,HttpTestingController } from '@angular/common/http/testing';
import { OutletPaymentsComponent } from './outlet-payments.component';

describe('Outlet payment settings',()=>{
  function loadCashfree(http:HttpTestingController) {
    http.expectOne(r=>r.url.endsWith('/cashfree/onboarding')).flush({configured:true,status:'not_started'});
    http.expectOne(r=>r.url.endsWith('/cashfree/oauth')).flush({configured:true,connected:false});
  }
  function render() {
    TestBed.configureTestingModule({imports:[OutletPaymentsComponent],providers:[provideHttpClient(),provideHttpClientTesting()]});
    const fixture=TestBed.createComponent(OutletPaymentsComponent);
    const http=TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('outletId','central');
    fixture.componentRef.setInput('name','Central');
    fixture.detectChanges();
    loadCashfree(http);
    const get=http.expectOne(r=>r.url.endsWith('/payment-preferences/outlet'));
    expect(get.request.headers.get('X-Outlet-Id')).toBe('central');
    return {fixture,http,get};
  }

  it('explains a merchant email mismatch inline without exposing provider details',async()=>{
    const {fixture,http,get}=render();
    get.flush({cashfreeStorage:true,policy:{version:3,inherit:true,cash:true}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',connected:false});
    await fixture.whenStable();
    const component=fixture.componentInstance;
    component.linkOpen.set(true);
    component.merchantId.set('test_shop');
    const pending=component.linkExisting();
    http.expectOne(r=>r.url.endsWith('/cashfree/onboarding/existing')).flush(
      {detail:'The Cashfree merchant email must match your sign-in email. Private details'},
      {status:403,statusText:'Forbidden'});
    await pending;
    fixture.detectChanges();
    const alert=fixture.nativeElement.querySelector('.cashfree [role="alert"]');
    expect(alert.textContent).toContain('Connect with OAuth');
    expect(alert.textContent).not.toContain('Private details');
    expect(fixture.nativeElement.querySelector('.merchant-link input').value).toBe('test_shop');
    http.verify();
  });

  it('identifies rejected test keys beside Razorpay and allows another attempt',async()=>{
    const {fixture,http,get}=render();
    get.flush({cashfreeStorage:true,policy:{version:3,inherit:true,cash:true}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',direct:true,connected:false});
    await fixture.whenStable();
    const pending=fixture.componentInstance.manage();
    http.expectOne(r=>r.url.endsWith('/razorpay/connect')).flush(
      {detail:'Razorpay rejected the test keys. Internal details'}, {status:400,statusText:'Bad request'});
    await pending;
    fixture.detectChanges();
    const alert=fixture.nativeElement.querySelector('[aria-labelledby="razorpay-title"] [role="alert"]');
    expect(alert.textContent).toContain('administrator');
    expect(alert.textContent).not.toContain('Internal details');
    expect(fixture.componentInstance.canManage()).toBeTrue();
    http.verify();
  });

  it('links an existing merchant using the pending ID and keeps outlet settings unchanged',async()=>{
    const {fixture,http,get}=render();
    get.flush({cashfreeStorage:true,policy:{version:3,inherit:true,cash:true}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',connected:false});
    await fixture.whenStable();
    const component=fixture.componentInstance;
    component.cashfree.set({configured:true,environment:'sandbox',status:'pending_kyc',merchantId:'pending',rawStatus:null,lastSyncedAt:null});
    fixture.detectChanges();
    const link=Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find(b=>b.textContent?.includes('Link existing merchant'));
    link!.click();
    fixture.detectChanges();
    const field=fixture.nativeElement.querySelector('.merchant-link input');
    field.value='  test_shop  ';
    field.dispatchEvent(new Event('input'));
    const action=component.linkExisting();
    await component.linkExisting();
    const post=http.expectOne(r=>r.url.endsWith('/cashfree/onboarding/existing'));
    expect(post.request.body).toEqual({merchantId:'test_shop',previousMerchantId:'pending'});
    post.flush({configured:true,environment:'sandbox',status:'active',merchantId:'test_shop'});
    await action;
    expect(component.linkOpen()).toBeFalse();
    expect(component.cashfreeReady()).toBeTrue();
    expect(component.dirty()).toBeFalse();
    http.verify();
  });

  it('submits the matching Cashfree state once, then reloads both gateway statuses',async()=>{
    const original=location.href;
    try {
      sessionStorage.setItem('cashfree-oauth','expected');
      history.replaceState(null,'',location.pathname+'?state=expected&code=mock&merchant_id=untrusted');
      TestBed.configureTestingModule({imports:[OutletPaymentsComponent],providers:[provideHttpClient(),provideHttpClientTesting()]});
      const fixture=TestBed.createComponent(OutletPaymentsComponent);
      const http=TestBed.inject(HttpTestingController);
      fixture.componentRef.setInput('outletId','central');
      fixture.componentRef.setInput('name','Central');
      fixture.detectChanges();
      const post=http.expectOne(r=>r.url.endsWith('/cashfree/oauth/callback'));
      expect(post.request.body).toEqual({code:'mock',state:'expected'});
      expect(location.search).toBe('');
      post.flush({connected:true});
      await Promise.resolve();
      http.expectOne(r=>r.url.endsWith('/cashfree/onboarding')).flush({configured:true,status:'not_started'});
      http.expectOne(r=>r.url.endsWith('/cashfree/oauth')).flush({configured:true,connected:true,merchantId:'verified'});
      http.expectOne(r=>r.url.endsWith('/payment-preferences/outlet')).flush({cashfreeStorage:true,policy:{version:1,inherit:true,cash:true}});
      await Promise.resolve();
      http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',connected:false});
      await fixture.whenStable();
      expect(fixture.componentInstance.cashfreeReady()).toBeTrue();
      expect(fixture.componentInstance.cashfreeOAuth()?.merchantId).toBe('verified');
      http.verify();
    } finally {
      history.replaceState(null,'',original);
      sessionStorage.removeItem('cashfree-oauth');
    }
  });

  for(const query of ['state=correct&error=access_denied','state=wrong&code=untrusted']) {
    it('cleans an unsuccessful Cashfree return without posting a code '+query,async()=>{
      const original=location.href;
      try {
        sessionStorage.setItem('cashfree-oauth','correct');
        history.replaceState(null,'',location.pathname+'?'+query+'&keep=1');
        const {fixture,http,get}=render();
        get.flush({});
        await fixture.whenStable();
        expect(location.search).toBe('?keep=1');
        expect(fixture.componentInstance.cashfreeNote()).toContain(query.includes('wrong')?'expired':'cancelled');
        expect(sessionStorage.getItem('cashfree-oauth')).toBeNull();
        http.verify();
      } finally {
        history.replaceState(null,'',original);
        sessionStorage.removeItem('cashfree-oauth');
      }
    });
  }

  it('keeps restaurant defaults when storage is not installed',async()=>{
    const {fixture,http,get}=render();
    get.flush({});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Restaurant defaults apply');
    const action = fixture.nativeElement.querySelector('.account button');
    expect(action.textContent).toContain('Connect Razorpay');
    expect(action.disabled).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Setup required');
    expect(fixture.nativeElement.textContent).toContain('activate payment storage');
    http.verify();
  });

  it('keeps Razorpay visible when no outlet is selected',()=>{
    const {fixture,get,http}=render();
    get.flush({});
    fixture.componentRef.setInput('outletId','');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Select a billing outlet');
    expect(fixture.nativeElement.querySelector('.account button').disabled).toBeTrue();
    http.verify();
  });

  it('offers a retry after a settings error',async()=>{
    const {fixture,get,http}=render();
    get.flush({}, {status:503,statusText:'Unavailable'});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Unavailable');
    expect(fixture.nativeElement.querySelector('[aria-describedby="razorpay-help"]').disabled).toBeTrue();
    fixture.nativeElement.querySelector('.account button').click();
    loadCashfree(http);
    http.expectOne(r=>r.url.endsWith('/payment-preferences/outlet')).flush({});
    await fixture.whenStable();
    expect(fixture.componentInstance.status()).toBe('Setup required');
    http.verify();
  });

  it('verifies a direct test account without redirecting or sending credentials',async()=>{
    const {fixture,get,http}=render();
    get.flush({policy:{version:1,inherit:true,cash:true}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',direct:true,connected:false});
    await fixture.whenStable();
    fixture.detectChanges();
    const action=fixture.nativeElement.querySelector('.account button');
    expect(action.textContent).toContain('Verify & connect test account');
    action.click();
    const verify=http.expectOne(r=>r.url.endsWith('/razorpay/connect'));
    expect(verify.request.method).toBe('POST');
    expect(verify.request.body).toEqual({});
    verify.flush({connected:true});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No real charges');
    expect(action.textContent).toContain('Disconnect');
    http.verify();
  });

  for (const connected of [true,false]) {
    it('shows the correct action when connected is '+connected,async()=>{
      const {fixture,get,http}=render();
      get.flush({policy:{version:1,inherit:true,cash:true}});
      await Promise.resolve();
      http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',connected});
      await fixture.whenStable();
      fixture.detectChanges();
      const action=fixture.nativeElement.querySelector('.account button');
      expect(action.disabled).toBeFalse();
      expect(action.textContent).toContain(connected?'Disconnect':'Connect Razorpay');
      http.verify();
    });
  }

  it('requires receiving details only for manual methods and allows Razorpay by itself',async()=>{
    const {fixture,http,get}=render();
    get.flush({policy:{version:1,inherit:true,cash:false,upi:true,bankTransfer:false,
      creditCard:true,debitCard:false,online:false,payee:'',terminal:''}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',direct:true,connected:true});
    await fixture.whenStable();
    const component=fixture.componentInstance;
    component.patch({inherit:false,online:true,payee:' ',terminal:' '});
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#payee-error')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#terminal-error')).not.toBeNull();
    await component.save();
    http.expectNone(r=>r.method==='PUT');
    component.patch({upi:false,creditCard:false,online:false});
    expect(component.canSave()).toBeFalse();
    component.patch({online:true});
    expect(component.canSave()).toBeTrue();
    const saving=component.save();
    const put=http.expectOne(r=>r.method==='PUT');
    expect(put.request.body.online).toBeTrue();
    expect(put.request.headers.get('X-Outlet-Id')).toBe('central');
    put.flush({policy:{...put.request.body,version:2}});
    await saving;
    http.verify();
  });

  it('keeps sandbox checkout disabled before the gateway storage upgrade',async()=>{
    const {fixture,http,get}=render();
    get.flush({cashfreeStorage:false,policy:{version:1,inherit:false,cash:true,online:false}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:null,connected:false});
    await fixture.whenStable();
    fixture.componentInstance.cashfree.set({configured:true,status:'active',environment:'sandbox',merchantId:'shop',rawStatus:'ACTIVE',lastSyncedAt:null});
    fixture.detectChanges();
    expect(fixture.componentInstance.cashfreeReady()).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('sandbox payment storage');
    http.verify();
  });

  it('saves Cashfree for only the selected outlet and keeps the policy version',async()=>{
    const {fixture,http,get}=render();
    get.flush({cashfreeStorage:true,policy:{version:5,inherit:false,cash:true,upi:false,creditCard:false,debitCard:false,online:false,bankTransfer:false,payee:'',terminal:''}});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:'test',connected:false});
    await fixture.whenStable();
    const component=fixture.componentInstance;
    component.cashfree.set({configured:true,status:'active',environment:'sandbox',merchantId:'shop',rawStatus:'ACTIVE',lastSyncedAt:null});
    component.toggle('online');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('select').value).toBe('cashfree');
    const save=component.save();
    const put=http.expectOne(r=>r.method==='PUT');
    expect(put.request.headers.get('X-Outlet-Id')).toBe('central');
    expect(put.request.body).toEqual(jasmine.objectContaining({online:true,gateway:'cashfree',version:5}));
    put.flush({policy:{...put.request.body,version:6}});
    await save;
    http.verify();
  });

  it('sends the selected outlet and existing policy version when overriding defaults',async()=>{
    const {fixture,http,get}=render();
    const policy={version:3,inherit:true,cash:true,upi:false,creditCard:false,debitCard:false,online:false,bankTransfer:false,payee:'',terminal:''};
    get.flush({policy});
    await Promise.resolve();
    http.expectOne(r=>r.url.endsWith('/payment-connections/razorpay')).flush({mode:null,connected:false});
    await fixture.whenStable();
    const component=fixture.componentInstance;
    component.patch({inherit:false,bankTransfer:true,payee:'counter'});
    expect(component.dirty()).toBeTrue();
    const saving=component.save();
    const put=http.expectOne(r=>r.method==='PUT');
    expect(put.request.headers.get('X-Outlet-Id')).toBe('central');
    expect(put.request.body.version).toBe(3);
    put.flush({policy:{...put.request.body,version:4}});
    await saving;
    expect(component.dirty()).toBeFalse();
    http.verify();
  });
});
