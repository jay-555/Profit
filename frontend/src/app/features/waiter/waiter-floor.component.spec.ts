import { TestBed } from '@angular/core/testing';
import { WaiterFloorComponent } from './waiter-floor.component';
import { LiveTable, LiveTablesService } from '../../core/tenant/live-tables.service';

describe('Waiter floor presentation', () => {
  const rows: LiveTable[] = [
    {tableId:'a',areaId:'ground',areaName:'Ground',label:'T-01',seats:4,status:'available',version:0,sessionId:null,guestCount:null},
    {tableId:'b',areaId:'ground',areaName:'Ground',label:'T-02',seats:4,status:'occupied',version:1,sessionId:'session',guestCount:2},
    {tableId:'c',areaId:'roof',areaName:'Rooftop',label:'T-03',seats:2,status:'cleaning',version:2,sessionId:null,guestCount:null}
  ];
  function render() {
    TestBed.configureTestingModule({imports:[WaiterFloorComponent],providers:[{provide:LiveTablesService,useValue:jasmine.createSpyObj('LiveTablesService',['findCustomer','findScopedCustomer','attachCustomer'])}]});
    const fixture=TestBed.createComponent(WaiterFloorComponent);
    fixture.componentRef.setInput('tables',rows);
    fixture.componentRef.setInput('scopeKey','tenant/outlet/revision-1');
    fixture.componentRef.setInput('customerScope',{tenantId:'tenant',outletId:'outlet'});
    fixture.detectChanges();
    return fixture;
  }
  it('renders grouped tables and all status counts without mutation actions',()=>{
    const fixture=render();
    expect(fixture.componentInstance.counts()).toEqual({total:3,available:1,occupied:1,cleaning:1});
    expect(fixture.nativeElement.querySelectorAll('article.waiter-table').length).toBe(3);
    expect(fixture.nativeElement.querySelectorAll('article button').length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('article a, article input').length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Order subtotal unavailable');
  });
  it('filters by area and status and restores the full list',()=>{
    const fixture=render(),component=fixture.componentInstance;
    component.area.set('ground');component.status.set('occupied');fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('article.waiter-table').length).toBe(1);
    expect(fixture.nativeElement.querySelector('article').textContent).toContain('T-02');
    component.status.set('cleaning');fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No matching tables');
    component.clearFilters();fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('article.waiter-table').length).toBe(3);
  });
  it('selects available tables only and validates capacity before onboarding',()=>{
    const fixture=render(),c=fixture.componentInstance;
    c.selectTable('b');expect(c.selected()).toBeNull();
    c.selectTable('c');expect(c.selected()).toBeNull();
    c.selectTable('unknown');expect(c.selected()).toBeNull();
    c.selectTable('a');expect(c.selected()?.tableId).toBe('a');
    for(const value of [0,5,1.5,NaN]){
      c.guests.set(value);c.continueToCustomer();expect(c.onboarding()).toBeFalse();
    }
    c.guests.set(4);c.continueToCustomer();fixture.detectChanges();
    expect(c.onboarding()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('No session has been created');
    c.clearSelection();expect(c.selected()).toBeNull();
  });
  it('invalidates selection after version, capacity, availability or scope changes',()=>{
    const fixture=render(),c=fixture.componentInstance;
    for(const change of [{version:1},{seats:3},{status:'occupied' as const,sessionId:'new'}]){
      fixture.componentRef.setInput('tables',rows);fixture.detectChanges();
      c.selectTable('a');expect(c.selected()).not.toBeNull();
      fixture.componentRef.setInput('tables',[{...rows[0],...change},...rows.slice(1)]);fixture.detectChanges();
      expect(c.selected()).toBeNull();expect(c.onboarding()).toBeFalse();
    }
    fixture.componentRef.setInput('tables',rows);fixture.detectChanges();c.selectTable('a');
    fixture.componentRef.setInput('scopeKey','tenant/outlet/revision-2');fixture.detectChanges();
    expect(c.selected()).toBeNull();
  });
  it('prevents selection while floor is loading or context is missing',()=>{
    const fixture=render(),c=fixture.componentInstance;
    fixture.componentRef.setInput('loading',true);fixture.detectChanges();c.selectTable('a');
    expect(c.selected()).toBeNull();
    fixture.componentRef.setInput('loading',false);fixture.componentRef.setInput('scopeKey','');fixture.detectChanges();
    c.selectTable('a');expect(c.selected()).toBeNull();
  });
  it('validates customer details but never emits a mutation while opening is disabled',()=>{
    const fixture=render(),c=fixture.componentInstance;
    const emitted=jasmine.createSpy('open');c.openRequested.subscribe(emitted);
    c.selectTable('a');c.continueToCustomer();fixture.detectChanges();
    expect(c.normalizedCustomer()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Customer lookup is not enabled yet');
    expect(fixture.nativeElement.querySelector('app-dining-customer')).toBeNull();
    c.acceptCustomer({phone:'9876543210',name:null},c.customerContext());
    expect(c.normalizedCustomer()).toBeNull();
    expect(c.canSubmit()).toBeFalse();c.submitCustomer();expect(emitted).not.toHaveBeenCalled();
    expect(TestBed.inject(LiveTablesService).findScopedCustomer).not.toHaveBeenCalled();
  });
  it('accepts only resolved valid identity in the current context and never activates opening',()=>{
    const fixture=render(),c=fixture.componentInstance;
    fixture.componentRef.setInput('lookupAllowed',true);fixture.detectChanges();
    c.selectTable('a');c.continueToCustomer();fixture.detectChanges();
    const key=c.customerContext();
    c.acceptCustomer({phone:'invalid',name:null},key);expect(c.normalizedCustomer()).toBeNull();
    c.acceptCustomer({phone:'98765 43210',name:null},key);expect(c.normalizedCustomer()).toEqual({phone:'+919876543210',name:null});
    expect(c.canSubmit()).toBeFalse();
    fixture.componentRef.setInput('scopeKey','tenant/outlet/revision-3');fixture.detectChanges();
    expect(c.selected()).toBeNull();expect(c.normalizedCustomer()).toBeNull();
    c.acceptCustomer({phone:'9876543210',name:null},key);expect(c.normalizedCustomer()).toBeNull();
  });
  it('clears resolved identity on back, table revision and lookup revocation',()=>{
    const fixture=render(),c=fixture.componentInstance;
    fixture.componentRef.setInput('lookupAllowed',true);fixture.detectChanges();
    c.selectTable('a');c.continueToCustomer();c.acceptCustomer({phone:'9876543210',name:'Customer'},c.customerContext());
    c.backToGuests();expect(c.normalizedCustomer()).toBeNull();
    c.continueToCustomer();c.acceptCustomer({phone:'9876543210',name:null},c.customerContext());
    fixture.componentRef.setInput('lookupAllowed',false);fixture.detectChanges();expect(c.normalizedCustomer()).toBeNull();
    fixture.componentRef.setInput('lookupAllowed',true);fixture.detectChanges();expect(c.normalizedCustomer()).toBeNull();
    c.acceptCustomer({phone:'9876543210',name:null},c.customerContext());
    fixture.componentRef.setInput('tables',[{...rows[0],version:1},...rows.slice(1)]);fixture.detectChanges();expect(c.normalizedCustomer()).toBeNull();
  });
  it('emits only the scoped occupied table selection and never a mutation',()=>{
    const fixture=render(),c=fixture.componentInstance;
    const read=jasmine.createSpy('read'),write=jasmine.createSpy('write');
    c.sessionRequested.subscribe(read);c.openRequested.subscribe(write);
    c.selectOccupied('b');expect(read).not.toHaveBeenCalled();
    fixture.componentRef.setInput('canReadSession',true);fixture.detectChanges();
    c.selectOccupied('a');c.selectOccupied('c');expect(read).not.toHaveBeenCalled();
    c.selectOccupied('b');
    expect(read).toHaveBeenCalledOnceWith({scopeKey:'tenant/outlet/revision-1',tableId:'b',sessionId:'session',version:1});
    expect(write).not.toHaveBeenCalled();
  });
});
