import { validTickets } from './kot-dispatch.component';
describe('Kitchen dispatch response validation',()=>{
 const ticket={id:'10000000-0000-0000-0000-000000000001',stationId:'20000000-0000-0000-0000-000000000001',stationName:'Kitchen',status:'queued',version:0};
 it('accepts a valid ticket',()=>expect(validTickets([ticket])).toBeTrue());
 it('rejects empty and malformed responses',()=>{for(const value of [null,{},[],[null],[{...ticket,id:'bad'}],[{...ticket,stationName:' '}],[{...ticket,status:'unknown'}],[{...ticket,version:-1}],[{...ticket,version:0.5}]])expect(validTickets(value)).toBeFalse();});
 it('rejects duplicate ticket and station identities',()=>{expect(validTickets([ticket,ticket])).toBeFalse();expect(validTickets([ticket,{...ticket,id:'10000000-0000-0000-0000-000000000002'}])).toBeFalse();});
});

import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { of, throwError, Subject } from 'rxjs';
import { KotDispatchComponent } from './kot-dispatch.component';
describe('Waiter kitchen dispatch recovery',()=>{
 const scope={tenantId:'tenant',outletId:'outlet',userId:'waiter'};
 const order='order',key=['hos_kot_v1',scope.userId,scope.tenantId,scope.outletId,order].join(':');
 const ticket={id:'10000000-0000-0000-0000-000000000001',stationId:'20000000-0000-0000-0000-000000000001',stationName:'Kitchen',status:'queued',version:0};
 let http:jasmine.SpyObj<HttpClient>;
 beforeEach(()=>{
  localStorage.removeItem(key);http=jasmine.createSpyObj('HttpClient',['post']);
  TestBed.configureTestingModule({imports:[KotDispatchComponent],providers:[{provide:HttpClient,useValue:http}]});
 });
 afterEach(()=>localStorage.removeItem(key));
 function mount(){
  const f=TestBed.createComponent(KotDispatchComponent);
  f.componentRef.setInput('scope',scope);f.componentRef.setInput('orderId',order);f.componentRef.setInput('version',2);f.componentRef.setInput('waiterMode',true);f.detectChanges();return f;
 }
 it('replays the same persisted identity after an ambiguous response and remount',fakeAsync(()=>{
  let f=mount();http.post.and.returnValue(throwError(()=>new HttpErrorResponse({status:0})));
  f.componentInstance.review.set(true);void f.componentInstance.send();tick();
  const first=http.post.calls.mostRecent().args[1];expect(localStorage.getItem(key)).not.toBeNull();f.destroy();
  f=mount();http.post.and.returnValue(of([ticket]));
  f.componentInstance.review.set(true);void f.componentInstance.send();tick();
  expect(http.post.calls.mostRecent().args[1]).toEqual(first);
  expect(f.componentInstance.attempt()?.tickets).toEqual([ticket]);f.destroy();
 }));
 it('shows reviewed subtotal, accessible busy state and authoritative status in waiter mode',fakeAsync(()=>{
  const f=mount();f.componentRef.setInput('itemCount',2);f.componentRef.setInput('subtotal',390);
  f.componentInstance.review.set(true);f.detectChanges();
  expect(f.nativeElement.textContent).toContain('2 items');expect(f.nativeElement.textContent).toContain('390.00');
  expect(f.nativeElement.textContent).toContain('before taxes and discounts');
  const response=new Subject<unknown>();http.post.and.returnValue(response);
  void f.componentInstance.send();f.detectChanges();
  expect(f.nativeElement.querySelector('section').getAttribute('aria-busy')).toBe('true');
  response.next([ticket]);response.complete();tick();f.detectChanges();
  f.componentRef.setInput('alreadyDispatched',true);f.detectChanges();
  expect(f.nativeElement.textContent).toContain('Kitchen dispatch already recorded for this order.');
  expect(f.nativeElement.textContent).not.toContain('last dispatch response');f.destroy();
 }));
 it('blocks a saved attempt after order revision changes without replacing its identity',fakeAsync(()=>{
  localStorage.setItem(key,JSON.stringify({id:ticket.id,version:1}));
  const f=mount();expect(f.componentInstance.staleAttempt()).toBeTrue();
  f.componentInstance.review.set(true);void f.componentInstance.send();tick();
  expect(http.post).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(key)!).version).toBe(1);
  expect(f.nativeElement.textContent).toContain('older order revision');f.destroy();
 }));
 it('keeps committed receipt visible and emits refresh if receipt persistence fails',fakeAsync(()=>{
  const f=mount(),response=new Subject<unknown>();http.post.and.returnValue(response);
  const emitted=jasmine.createSpy('dispatched');f.componentInstance.dispatched.subscribe(emitted);
  f.componentInstance.review.set(true);void f.componentInstance.send();
  spyOn(Storage.prototype,'setItem').and.throwError('storage unavailable');
  response.next([ticket]);response.complete();tick();f.detectChanges();
  expect(f.componentInstance.attempt()?.tickets).toEqual([ticket]);
  expect(emitted).toHaveBeenCalledTimes(1);expect(f.componentInstance.storageFailed()).toBeTrue();f.destroy();
 }));
 it('blocks another send when authoritative tickets already exist',fakeAsync(()=>{
  const f=mount();f.componentRef.setInput('alreadyDispatched',true);f.detectChanges();
  f.componentInstance.review.set(true);void f.componentInstance.send();tick();expect(http.post).not.toHaveBeenCalled();f.destroy();
 }));
 it('serializes pending dispatch and ignores response after scope replacement',fakeAsync(()=>{
  const f=mount(),response=new Subject<unknown>();http.post.and.returnValue(response);
  const emitted=jasmine.createSpy('dispatched');f.componentInstance.dispatched.subscribe(emitted);
  f.componentInstance.review.set(true);void f.componentInstance.send();void f.componentInstance.send();
  expect(http.post.calls.count()).toBe(1);
  f.componentRef.setInput('scope',{...scope,outletId:'other'});f.detectChanges();
  response.next([ticket]);response.complete();tick();expect(emitted).not.toHaveBeenCalled();expect(f.componentInstance.attempt()).toBeNull();f.destroy();
 }));
});

describe('One-tap kitchen dispatch',()=>{
 const scope={tenantId:'tenant',outletId:'outlet',userId:'cashier'};
 const key=['hos_kot_v1',scope.userId,scope.tenantId,scope.outletId,'order'].join(':');
 const ticket={id:'10000000-0000-0000-0000-000000000001',stationId:'20000000-0000-0000-0000-000000000001',stationName:'Kitchen',status:'queued',version:0};
 let http:jasmine.SpyObj<HttpClient>;
 beforeEach(()=>{localStorage.removeItem(key);http=jasmine.createSpyObj('HttpClient',['post']);TestBed.configureTestingModule({imports:[KotDispatchComponent],providers:[{provide:HttpClient,useValue:http}]});});
 afterEach(()=>localStorage.removeItem(key));
 it('sends once without the review step when autoSend is set',fakeAsync(()=>{
  http.post.and.returnValue(of([ticket]));
  const f=TestBed.createComponent(KotDispatchComponent),started=jasmine.createSpy('started');
  f.componentInstance.autoSendStarted.subscribe(started);
  f.componentRef.setInput('scope',scope);f.componentRef.setInput('orderId','order');f.componentRef.setInput('version',1);f.componentRef.setInput('autoSend',true);
  f.detectChanges();tick();f.detectChanges();
  expect(http.post).toHaveBeenCalledTimes(1);expect(started).toHaveBeenCalledTimes(1);
  expect(f.componentInstance.attempt()?.tickets).toEqual([ticket]);
  f.detectChanges();tick();expect(http.post).toHaveBeenCalledTimes(1);f.destroy();
 }));
 it('does not auto-send while disabled',fakeAsync(()=>{
  const f=TestBed.createComponent(KotDispatchComponent);
  f.componentRef.setInput('scope',scope);f.componentRef.setInput('orderId','order');f.componentRef.setInput('version',1);f.componentRef.setInput('disabled',true);f.componentRef.setInput('autoSend',true);
  f.detectChanges();tick();expect(http.post).not.toHaveBeenCalled();f.destroy();
 }));
});
