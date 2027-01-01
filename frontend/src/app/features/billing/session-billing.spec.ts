import {operationKey,QueueRow,SessionPreview,validPreview,validRow} from './session-billing';

describe('Session checkout safeguards',()=>{
 const orderId=crypto.randomUUID();
 const row:QueueRow={tableLabels:['A1','A2'],billId:null,settled:false,blocker:null,
  request:{requestId:crypto.randomUUID(),sessionId:crypto.randomUUID(),status:'ready',
   requestedAt:new Date().toISOString(),revision:'A'.repeat(64)}};
 const p:SessionPreview={...row.request,currency:'INR',previewFingerprint:'b'.repeat(64),
  coverage:[{orderId,version:2}],lines:[{orderId,line:{orderItemId:crypto.randomUUID(),
   itemName:'Tea',quantity:1,totalMinor:10500}}],
  totals:{totalMinor:10500,taxableMinor:10000,taxMinor:500,roundingMinor:0}};
 it('requires a verified issued bill before payment',()=>{
  expect(validRow(row)).toBeTrue();
  const issued:QueueRow={...row,request:{...row.request,status:'issued'}};
  expect(validRow(issued)).toBeFalse();
  expect(validRow({...issued,billId:crypto.randomUUID()})).toBeTrue();
 });
 it('rejects another visit or changed estimate',()=>{
  expect(validPreview(p,row.request)).toBeTrue();
  expect(validPreview({...p,revision:'D'.repeat(64)},row.request)).toBeFalse();
  expect(validPreview({...p,sessionId:crypto.randomUUID()},row.request)).toBeFalse();
 });
 it('rejects incorrect tax, duplicate lines and incomplete coverage',()=>{
  expect(validPreview({...p,totals:{...p.totals,taxMinor:0}},row.request)).toBeFalse();
  expect(validPreview({...p,lines:[...p.lines,...p.lines]},row.request)).toBeFalse();
  expect(validPreview({...p,coverage:[]},row.request)).toBeFalse();
 });
 it('separates recovery keys by actor, visit, outlet and action',()=>{
  const s={tenantId:'t',outletId:'o',userId:'u'};
  const key=operationKey(s,'visit','issue');
  expect(operationKey({...s,outletId:'other'},'visit','issue')).not.toBe(key);
  expect(operationKey({...s,userId:'other'},'visit','issue')).not.toBe(key);
  expect(operationKey(s,'visit','settle')).not.toBe(key);
  expect(operationKey(s,'other','issue')).not.toBe(key);
 });
});
import {TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {provideHttpClientTesting,HttpTestingController} from '@angular/common/http/testing';
import {provideRouter} from '@angular/router';
import {PermissionService} from '../../core/auth/permission.service';
import {SessionDeskComponent} from './session-desk.component';

describe('Cashier session desk',()=>{
 for(const width of [360,1024]){
  it('renders the queue and clears the preview offline at '+width+'px',async()=>{
   TestBed.configureTestingModule({imports:[SessionDeskComponent],providers:[provideHttpClient(),provideHttpClientTesting(),provideRouter([]),
    {provide:PermissionService,useValue:{hasPermission:()=>true,permissions:()=>['billing:settle']}}]});
   const fixture=TestBed.createComponent(SessionDeskComponent),http=TestBed.inject(HttpTestingController);
   const scope={tenantId:crypto.randomUUID(),outletId:crypto.randomUUID(),userId:crypto.randomUUID()};
   fixture.componentRef.setInput('scope',scope);
   const host:HTMLElement=fixture.nativeElement;
   host.style.cssText='display:block;width:'+width+'px';
   fixture.detectChanges();
   const desk=fixture.componentInstance;
   const row:QueueRow={tableLabels:['Terrace 1','Terrace 2'],billId:null,settled:false,blocker:null,
    request:{requestId:crypto.randomUUID(),sessionId:crypto.randomUUID(),status:'ready',
     requestedAt:new Date().toISOString(),revision:'A'.repeat(64)}};
   const load=desk.load();
   const queue=http.expectOne(req=>req.url.includes('bill-requests'));
   expect(queue.request.headers.get('X-Outlet-Id')).toBe(scope.outletId);
   queue.flush({items:[row],offset:0,limit:20});
   await load;fixture.detectChanges();
   expect(host.textContent).toContain('Review invoice');
   const review=desk.review(row),orderId=crypto.randomUUID();
   http.expectOne(req=>req.url.endsWith('/preview')).flush({...row.request,currency:'INR',
    previewFingerprint:'a'.repeat(64),coverage:[{orderId,version:1}],
    totals:{totalMinor:10500,taxableMinor:10000,taxMinor:500,roundingMinor:0},
    lines:[{orderId,line:{orderItemId:crypto.randomUUID(),itemName:'Tea',quantity:1,totalMinor:10500}}]});
   await review;fixture.detectChanges();
   expect(host.textContent).toContain('Confirm and issue invoice');
   expect(host.scrollWidth).toBeLessThanOrEqual(width);
   desk.disconnect();fixture.detectChanges();
   expect(host.textContent).not.toContain('Invoice total');
   expect(desk.preview()).toBeNull();
   http.verify();fixture.destroy();
  });
 }
});
