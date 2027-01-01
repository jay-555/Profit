import { TestBed } from '@angular/core/testing';
import { Component, viewChild } from '@angular/core';
import { ModalComponent } from '../../shared/ui/modal.component';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { PermissionService } from '../../core/auth/permission.service';
import { VerifiedPaymentComponent } from './verified-payment.component';

@Component({
  imports:[ModalComponent,VerifiedPaymentComponent],
  template:`<app-modal heading="Bill" [open]="true">
    <app-verified-payment [preferences]="preferences" url="/bills/test/payment-attempts"
      [headers]="headers" [version]="2" [available]="0" (changed)="changes++"/>
  </app-modal>`
})
class BillHost {
  readonly payment=viewChild.required(VerifiedPaymentComponent);
  readonly preferences={policy:{online:true}} as PaymentPreferences;
  readonly headers={'X-Outlet-Id':'one'};
  changes=0;
}

describe('Verified payments',()=>{
  const endpoint='/bills/test/payment-attempts';
  for(const outcome of ['dismiss','success','open error']) {
    it('yields the native bill dialog to resumed checkout and restores it on '+outcome,async()=>{
      TestBed.configureTestingModule({
        imports:[BillHost],
        providers:[provideHttpClient(),provideHttpClientTesting(),{provide:PermissionService,useValue:{permissions:()=>[]}}]
      });
      const fixture=TestBed.createComponent(BillHost);
      const http=TestBed.inject(HttpTestingController);
      const prior={id:'id',amountMinor:87200,method:'gateway',destination:'test',status:'pending',operationId:'op',version:1,providerOrder:'order'};
      fixture.detectChanges();
      http.expectOne(endpoint).flush([prior]);
      const dialog:HTMLDialogElement=fixture.nativeElement.querySelector('dialog');
      expect(dialog.open).toBeTrue();
      const browser=window as Window & {Razorpay?:unknown};
      const original=browser.Razorpay;
      let callbacks!: {modal:{ondismiss():void};handler(result:object):Promise<void>};
      browser.Razorpay=class {
        constructor(options:typeof callbacks){ callbacks=options; }
        open(){
          expect(dialog.open).toBeFalse();
          if(outcome==='open error') throw new Error('Unavailable');
        }
      };
      try {
        const host=fixture.componentInstance;
        const started=host.payment().start('gateway',prior);
        await Promise.resolve();
        const request=http.expectOne(endpoint);
        expect(request.request.body.operationId).toBe('op');
        request.flush({id:'id',orderId:'order',amountMinor:87200,key:'test'});
        await Promise.resolve();
        if(outcome==='open error') http.expectOne(endpoint).flush([prior]);
        await started;
        fixture.detectChanges();
        if(outcome!=='open error') {
          expect(dialog.open).toBeFalse();
          if(outcome==='success') {
            const verified=callbacks.handler({razorpay_order_id:'order',razorpay_payment_id:'pay',razorpay_signature:'sig'});
            http.expectOne(endpoint+'/id/checkout-result').flush({});
            await verified;
          }
          callbacks.modal.ondismiss();
          expect(host.changes).toBe(1);
        }
        fixture.detectChanges();
        expect(dialog.open).toBeTrue();
        http.verify();
      } finally {
        if(original===undefined) delete browser.Razorpay;
        else browser.Razorpay=original;
      }
    });
  }
  function render() {
    TestBed.configureTestingModule({
      imports:[VerifiedPaymentComponent],
      providers:[provideHttpClient(),provideHttpClientTesting(),{provide:PermissionService,useValue:{permissions:()=>['billing:settle']}}]
    });
    const fixture=TestBed.createComponent(VerifiedPaymentComponent);
    const http=TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('preferences',{cash:true,upi:true,creditCard:false,debitCard:false,policy:{bankTransfer:true,online:false}});
    fixture.componentRef.setInput('url',endpoint);
    fixture.componentRef.setInput('headers',{'X-Outlet-Id':'one'});
    fixture.componentRef.setInput('version',2);
    fixture.componentRef.setInput('available',70000);
    fixture.detectChanges();
    http.expectOne(endpoint).flush([]);
    return {component:fixture.componentInstance,fixture,http};
  }

  it('opens only one Cashfree sandbox modal and verifies the order even when dismissed',async()=>{
    const {component,fixture,http}=render();
    fixture.componentRef.setInput('preferences',{testMode:true,policy:{online:true,gateway:'cashfree'}});
    fixture.detectChanges();
    component.amount.set('123.45');
    await component.start('gateway');
    http.expectNone(endpoint);
    expect(component.notice()).toContain('10-digit');
    component.phone.set('9999999999');
    const browser=window as Window & {Cashfree?:unknown};
    const original=browser.Cashfree;
    const checkout=jasmine.createSpy('checkout').and.resolveTo({error:{message:'closed'}});
    const sdk=jasmine.createSpy('Cashfree').and.returnValue({checkout});
    browser.Cashfree=sdk;
    try {
      const run=component.start('gateway');
      await component.start('gateway');
      await Promise.resolve();
      const req=http.expectOne(endpoint);
      expect(req.request.body.customerPhone).toBe('9999999999');
      expect(req.request.body.amountMinor).toBe(12345);
      expect(req.request.body.expectedGateway).toBe('cashfree');
      expect(req.request.body.merchantId).toBeUndefined();
      req.flush({id:'attempt',provider:'cashfree',paymentSessionId:'session',amountMinor:12345,orderId:'bd_order'});
      await Promise.resolve();
      await Promise.resolve();
      expect(sdk).toHaveBeenCalledOnceWith({mode:'sandbox'});
      expect(checkout).toHaveBeenCalledOnceWith({paymentSessionId:'session',redirectTarget:'_modal'});
      const verify=http.expectOne(endpoint+'/attempt/checkout-result');
      expect(verify.request.body).toEqual({orderId:'bd_order'});
      verify.flush({}, {status:202,statusText:'Pending'});
      await run;
      expect(component.busy()).toBeFalse();
      http.verify();
    } finally {
      if(original===undefined) delete browser.Cashfree;
      else browser.Cashfree=original;
    }
  });

  it('only offers enabled channels and limits new payments to unreserved money',async()=>{
    const {component,http}=render();
    expect(component.options().map(m=>m.code)).toEqual(['upi','bank_transfer']);
    component.amount.set('700.01');
    await component.start('upi');
    http.expectNone(endpoint);
    component.amount.set('400');
    const submitted=component.start('upi');
    const req=http.expectOne(endpoint);
    expect(req.request.headers.get('X-Outlet-Id')).toBe('one');
    expect(req.request.body.amountMinor).toBe(40000);
    expect(req.request.body.expectedVersion).toBe(2);
    req.flush({});
    await submitted;
    http.verify();
  });

  it('requires merchant confirmation before posting a transfer',async()=>{
    const {component,http}=render();
    const pending={id:'id',amountMinor:40000,method:'upi',destination:'shop',status:'pending',operationId:'op',version:1,providerOrder:null};
    await component.resolve(pending,'123456',false);
    http.expectNone(endpoint+'/id/confirm');
    const submitted=component.resolve(pending,'123456',true);
    const req=http.expectOne(endpoint+'/id/confirm');
    expect(req.request.body.merchantConfirmed).toBeTrue();
    req.flush({});
    await submitted;
    http.verify();
  });
});
