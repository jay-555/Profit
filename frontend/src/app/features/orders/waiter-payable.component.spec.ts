import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';
import { WaiterPayableComponent, validEstimate } from './waiter-payable.component';

describe('Waiter session estimate',()=>{
  let fixture:ComponentFixture<WaiterPayableComponent>;
  let http:HttpTestingController;
  const context={scope:{tenantId:'tenant',outletId:'outlet'},session:'visit'};
  const snapshot=()=>({sessionId:'visit',currency:'INR',issued:false,revision:'A'.repeat(64),
    calculationVersion:'checkout-discounts-v1',asOf:new Date().toISOString(),
    draftSubtotalMinor:12525,confirmedPayableMinor:40950});
  const text=()=>fixture.nativeElement.textContent as string;
  const pending=()=>http.expectOne(r=>r.method==='GET'&&r.url.endsWith('/dining/sessions/visit/payable'));
  function set(name:string,value:unknown){
    fixture.componentRef.setInput(name,value);
    fixture.detectChanges();
  }
  beforeEach(()=>{
    TestBed.configureTestingModule({imports:[WaiterPayableComponent],providers:[provideHttpClient(),provideHttpClientTesting()]});
    http=TestBed.inject(HttpTestingController);
    fixture=TestBed.createComponent(WaiterPayableComponent);
    for(const [name,value] of Object.entries({context,connected:true,blocked:false,revision:'one'}))
      fixture.componentRef.setInput(name,value);
  });
  afterEach(()=>{fixture.destroy();http.verify();});

  it('uses the selected scope and shows confirmed and draft paise separately',()=>{
    fixture.detectChanges();
    const read=pending();
    expect(read.request.headers.get('X-Tenant-Id')).toBe('tenant');
    expect(read.request.headers.get('X-Outlet-Id')).toBe('outlet');
    expect(read.request.context.get(SKIP_UNAUTHORIZED_REDIRECT)).toBeTrue();
    read.flush(snapshot());fixture.detectChanges();
    expect(text()).toContain('409.50');
    expect(text()).toContain('125.25');
    set('revision','two');
    expect(text()).not.toContain('409.50');
    pending().flush({...snapshot(),confirmedPayableMinor:null});fixture.detectChanges();
    expect(text()).toContain('No confirmed items');
    expect(text()).not.toContain('409.50');
  });

  it('cancels old reads on outlet changes, disconnect and pending edits',()=>{
    fixture.detectChanges();
    const original=pending();
    set('context',{...context,scope:{...context.scope,outletId:'other'}});
    expect(original.cancelled).toBeTrue();
    const other=pending();
    expect(other.request.headers.get('X-Outlet-Id')).toBe('other');
    set('connected',false);
    expect(other.cancelled).toBeTrue();
    http.expectNone(()=>true);
    set('connected',true);
    pending().flush(snapshot());fixture.detectChanges();
    expect(text()).toContain('409.50');
    set('blocked',true);
    expect(text()).not.toContain('409.50');
    http.expectNone(()=>true);
    set('blocked',false);
    pending().flush(null,{status:409,statusText:'Conflict'});fixture.detectChanges();
    expect(text()).toContain('cashier');
    expect(text()).not.toContain('409.50');
  });

  it('expires a snapshot, retries, and drops timed out requests',fakeAsync(()=>{
    fixture.detectChanges();
    pending().flush(snapshot());fixture.detectChanges();
    expect(text()).toContain('409.50');
    tick(45001);fixture.detectChanges();
    expect(text()).not.toContain('409.50');
    fixture.nativeElement.querySelector('button').click();fixture.detectChanges();
    const retry=pending();
    tick(10001);fixture.detectChanges();
    expect(retry.cancelled).toBeTrue();
    expect(text()).toContain('unavailable');
  }));

  it('rejects untrusted, mismatched, expired and malformed financial data',()=>{
    const now=Date.now();
    for(const change of [{issued:true},{currency:'USD'},{sessionId:'different'},{revision:'x'},
      {calculationVersion:'other'},{draftSubtotalMinor:0.5},{confirmedPayableMinor:-1},
      {confirmedPayableMinor:undefined},{confirmedPayableMinor:Number.MAX_SAFE_INTEGER},
      {asOf:new Date(now-46000).toISOString()},{asOf:new Date(now+10000).toISOString()}])
      expect(validEstimate({...snapshot(),...change},'visit',now)).toBeFalse();
    expect(validEstimate({...snapshot(),confirmedPayableMinor:0},'visit',now)).toBeTrue();
  });
});
