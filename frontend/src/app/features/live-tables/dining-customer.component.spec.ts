import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { DiningCustomerComponent } from './dining-customer.component';
import { LiveTablesService } from '../../core/tenant/live-tables.service';

describe('Mobile-first customer detection',()=>{
  function render(){
    const api=jasmine.createSpyObj<LiveTablesService>('LiveTablesService',['findCustomer','findScopedCustomer','attachCustomer']);
    TestBed.configureTestingModule({imports:[DiningCustomerComponent],providers:[{provide:LiveTablesService,useValue:api}]});
    const fixture=TestBed.createComponent(DiningCustomerComponent);
    fixture.componentRef.setInput('scope',{tenantId:'tenant',outletId:'outlet'});
    fixture.componentRef.setInput('contextKey','table-1');
    fixture.componentRef.setInput('autoLookup',true);fixture.detectChanges();
    const c=fixture.componentInstance,selection=jasmine.createSpy('selection'),blocked=jasmine.createSpy('blocked');
    c.customerChange.subscribe(selection);c.onboardingBlocked.subscribe(blocked);
    return {api,fixture,c,selection,blocked};
  }
  it('debounces exact normalized lookup and recognizes existing unnamed customer',fakeAsync(()=>{
    const {api,c,selection,blocked}=render();api.findCustomer.and.returnValue(of({customer:{name:null}}));
    c.changePhone('98765');tick(400);expect(api.findCustomer).not.toHaveBeenCalled();
    c.changePhone('98765 43210');expect(blocked).toHaveBeenCalledWith(true);tick(349);expect(api.findCustomer).not.toHaveBeenCalled();
    tick(1);expect(api.findCustomer).toHaveBeenCalledOnceWith({tenantId:'tenant',outletId:'outlet'},'+919876543210');
    expect(c.match()).toBe('existing');expect(selection).toHaveBeenCalledWith({phone:'+919876543210',name:null});expect(blocked.calls.mostRecent().args[0]).toBeFalse();
  }));
  it('selects a new mobile-only customer and updates optional name',fakeAsync(()=>{
    const {api,c,selection}=render();api.findCustomer.and.returnValue(of({customer:null}));
    c.changePhone('9876543210');tick(350);expect(c.match()).toBe('new');
    expect(selection.calls.mostRecent().args[0]).toEqual({phone:'+919876543210',name:null});
    c.changeName(' Rahul ');expect(selection.calls.mostRecent().args[0]).toEqual({phone:'+919876543210',name:'Rahul'});
  }));
  it('ignores stale phone and context responses',fakeAsync(()=>{
    const {api,c,fixture,selection}=render();const old=new Subject<{customer:{name:string}|null}>();
    api.findCustomer.and.returnValue(old);c.changePhone('9876543210');tick(350);
    api.findCustomer.and.returnValue(of({customer:{name:'Current'}}));c.changePhone('9876543211');tick(350);
    old.next({customer:{name:'Stale'}});expect(c.name()).toBe('Current');
    fixture.componentRef.setInput('contextKey','table-2');fixture.detectChanges();
    expect(c.phone()).toBe('');expect(selection.calls.mostRecent().args[0]).toBeNull();
  }));
  it('keeps failed lookup unresolved and supports explicit retry',fakeAsync(()=>{
    const {api,c,blocked}=render();api.findCustomer.and.returnValue(throwError(()=>new HttpErrorResponse({status:429})));
    c.changePhone('9876543210');tick(350);expect(c.match()).toBeNull();expect(c.error()).toContain('Too many');expect(blocked.calls.mostRecent().args[0]).toBeTrue();
    api.findCustomer.and.returnValue(of({customer:null}));c.lookup();expect(c.selected()).toBeTrue();
    expect(blocked.calls.mostRecent().args[0]).toBeFalse();
  }));
  it('never treats malformed or denied lookup as a new customer',fakeAsync(()=>{
    const {api,c,selection,blocked}=render();
    api.findCustomer.and.returnValue(of({} as {customer:null}));
    c.changePhone('9876543210');tick(350);expect(c.match()).toBeNull();expect(c.selected()).toBeFalse();
    expect(selection.calls.mostRecent().args[0]).toBeNull();expect(blocked.calls.mostRecent().args[0]).toBeTrue();
    api.findCustomer.and.returnValue(throwError(()=>new HttpErrorResponse({status:403})));
    c.lookup();expect(c.error()).toContain('not authorized');expect(c.match()).toBeNull();
  }));
  it('cancels pending lookup on destruction',fakeAsync(()=>{
    const {api,c,fixture}=render();c.changePhone('9876543210');fixture.destroy();tick(350);
    expect(api.findCustomer).not.toHaveBeenCalled();
  }));
  it('uses scoped lookup only when explicitly selected',fakeAsync(()=>{
    const {api,c,fixture}=render();fixture.componentRef.setInput('scopedLookup',true);fixture.detectChanges();
    api.findScopedCustomer.and.returnValue(of({customer:null}));c.changePhone('9876543210');tick(350);
    expect(api.findScopedCustomer).toHaveBeenCalledTimes(1);expect(api.findCustomer).not.toHaveBeenCalled();
  }));
});
