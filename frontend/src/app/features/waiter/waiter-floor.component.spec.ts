import { TestBed } from '@angular/core/testing';
import { WaiterFloorComponent } from './waiter-floor.component';
import { LiveTable } from '../../core/tenant/live-tables.service';

describe('Waiter floor presentation', () => {
  const rows: LiveTable[] = [
    {tableId:'a',areaId:'ground',areaName:'Ground',label:'T-01',seats:4,status:'available',version:0,sessionId:null,guestCount:null},
    {tableId:'b',areaId:'ground',areaName:'Ground',label:'T-02',seats:4,status:'occupied',version:1,sessionId:'session',guestCount:2},
    {tableId:'c',areaId:'roof',areaName:'Rooftop',label:'T-03',seats:2,status:'cleaning',version:2,sessionId:null,guestCount:null}
  ];
  function render() {
    TestBed.configureTestingModule({imports:[WaiterFloorComponent]});
    const fixture=TestBed.createComponent(WaiterFloorComponent);
    fixture.componentRef.setInput('tables',rows);
    fixture.detectChanges();
    return fixture;
  }
  it('renders grouped tables and all status counts without operational actions',()=>{
    const fixture=render();
    expect(fixture.componentInstance.counts()).toEqual({total:3,available:1,occupied:1,cleaning:1});
    expect(fixture.nativeElement.querySelectorAll('article.waiter-table').length).toBe(3);
    expect(fixture.nativeElement.querySelectorAll('article button, article a, article input').length).toBe(0);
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
});
