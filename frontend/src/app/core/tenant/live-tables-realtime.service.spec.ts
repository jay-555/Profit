import { retryDelay } from './live-tables-realtime.service';
describe('live table reconnect delay',()=>{
 it('backs off after consecutive failures',()=>{expect([0,1,2,3,4].map(retryDelay)).toEqual([2000,4000,8000,16000,30000]);});
 it('caps repeated retries at thirty seconds',()=>{expect(retryDelay(100)).toBe(30000);});
});

import { TestBed, fakeAsync, tick, flushMicrotasks, discardPeriodicTasks } from '@angular/core/testing';
import { AuthService } from '../auth/auth.service';
import { LiveTablesRealtimeService, LIVE_TABLES_HUB_BUILDER, ORDER_COALESCE_MS, SERVER_OFF_RETRY_MS } from './live-tables-realtime.service';
describe('scoped realtime recovery',()=>{
 let service:LiveTablesRealtimeService;
 let handlers:Record<string,()=>void>;
 let reconnect:()=>void, reconnected:()=>Promise<void>, closed:()=>void;
 let hub:any;
 beforeEach(()=>{
  handlers={};
  hub={start:jasmine.createSpy('start').and.resolveTo(undefined),stop:jasmine.createSpy('stop').and.resolveTo(undefined),invoke:jasmine.createSpy('invoke').and.resolveTo(true),
   on:(name:string,fn:()=>void)=>handlers[name]=fn,off:(name:string)=>delete handlers[name],
   onreconnecting:(fn:()=>void)=>reconnect=fn,onreconnected:(fn:()=>Promise<void>)=>reconnected=fn,onclose:(fn:()=>void)=>closed=fn};
  const builder:any={withUrl:()=>builder,configureLogging:()=>builder,withAutomaticReconnect:()=>builder,build:()=>hub};
  TestBed.configureTestingModule({providers:[LiveTablesRealtimeService,{provide:AuthService,useValue:{user:()=>({id:'user'}),getAccessToken:async()=> 'token'}},{provide:LIVE_TABLES_HUB_BUILDER,useValue:()=>builder}]});
  service=TestBed.inject(LiveTablesRealtimeService);
 });
 it('invalidates on disconnect and reloads after authorized resubscription',fakeAsync(()=>{
  const floor=jasmine.createSpy('floor'),orders=jasmine.createSpy('orders'),kitchen=jasmine.createSpy('kitchen');
  const stop=service.connect('tenant','outlet','user',floor,orders,kitchen);
  flushMicrotasks();tick(ORDER_COALESCE_MS);
  expect(service.state()).toBe('subscribed');expect(hub.invoke).toHaveBeenCalledWith('Subscribe','tenant','outlet');
  floor.calls.reset();orders.calls.reset();kitchen.calls.reset();
  handlers['KitchenChanged']();handlers['KitchenChanged']();tick(ORDER_COALESCE_MS);
  expect(kitchen).toHaveBeenCalledTimes(1);
  reconnect();expect(service.state()).toBe('reconnecting');
  expect(floor).toHaveBeenCalledTimes(1);expect(orders).toHaveBeenCalledTimes(1);expect(kitchen).toHaveBeenCalledTimes(2);
  handlers['KitchenChanged']();tick(ORDER_COALESCE_MS);expect(kitchen).toHaveBeenCalledTimes(2);
  void reconnected();flushMicrotasks();tick(ORDER_COALESCE_MS);
  expect(hub.invoke).toHaveBeenCalledTimes(2);expect(service.state()).toBe('subscribed');expect(kitchen).toHaveBeenCalledTimes(3);
  closed();expect(service.state()).toBe('offline');expect(kitchen).toHaveBeenCalledTimes(4);
  stop();flushMicrotasks();tick(30000);expect(hub.start).toHaveBeenCalledTimes(1);
 }));
 it('polls after failed negotiation without an onclose and stops after teardown',fakeAsync(()=>{
  hub.start.and.rejectWith(new Error('offline'));
  const update=jasmine.createSpy('update');
  const stop=service.connect('tenant','outlet','user',update,update,update,update);
  flushMicrotasks();
  expect(update).not.toHaveBeenCalled();
  tick(30000);
  expect(update).toHaveBeenCalledTimes(1);
  stop();tick(30000);
  expect(update).toHaveBeenCalledTimes(1);
  discardPeriodicTasks();
 }));
 it('does not reload pages after a failed first connect, and re-checks slowly when the server has live updates off',fakeAsync(()=>{
  hub.invoke.and.resolveTo(false);
  hub.stop.and.callFake(async()=>{closed();});
  const floor=jasmine.createSpy('floor'),kitchen=jasmine.createSpy('kitchen');
  const stop=service.connect('tenant','outlet','user',floor,undefined,kitchen);
  flushMicrotasks();
  expect(service.state()).toBe('offline');
  expect(service.lastError()).toContain('switched off');
  expect(floor).not.toHaveBeenCalled();expect(kitchen).not.toHaveBeenCalled();
  tick(60000);flushMicrotasks();
  expect(hub.start).toHaveBeenCalledTimes(1);
  expect(floor).toHaveBeenCalledTimes(2);
  tick(SERVER_OFF_RETRY_MS);flushMicrotasks();
  expect(hub.start).toHaveBeenCalledTimes(2);
  stop();flushMicrotasks();discardPeriodicTasks();
 }));
});
