import { TestBed } from '@angular/core/testing';
import { WaiterSessionSummaryComponent } from './waiter-session-summary.component';
describe('Waiter session summary',()=>{
 const row={sessionId:'s',currency:'INR',draftCount:1,confirmedCount:2,cancelledCount:3,completedCount:4,draftSubtotal:100,confirmedSubtotal:900};
 function render(){
   TestBed.configureTestingModule({imports:[WaiterSessionSummaryComponent]});
   const fixture=TestBed.createComponent(WaiterSessionSummaryComponent);
   fixture.componentRef.setInput('sessionId','s');fixture.componentRef.setInput('state','ready');fixture.componentRef.setInput('summary',row);fixture.detectChanges();return fixture;
 }
 it('shows independent confirmed/draft values and excluded counts',()=>{
   const f=render(),text=f.nativeElement.textContent;
   expect(text).toContain('₹900.00');expect(text).toContain('₹100.00');expect(text).toContain('3 cancelled');expect(text).toContain('4 completed');expect(text).toContain('Final payable amount is not available');
 });
 it('hides old totals on loading, error or session change',()=>{
   const f=render();
   for(const state of ['loading','unavailable']){f.componentRef.setInput('state',state);f.detectChanges();expect(f.nativeElement.textContent).not.toContain('₹900.00');}
   f.componentRef.setInput('state','ready');f.componentRef.setInput('sessionId','other');f.detectChanges();expect(f.componentInstance.verified()).toBeNull();
 });
 it('distinguishes verified zero from unavailable',()=>{
   const f=render();f.componentRef.setInput('summary',{...row,draftCount:0,confirmedCount:0,draftSubtotal:0,confirmedSubtotal:0});f.detectChanges();
   expect(f.nativeElement.textContent).toContain('₹0.00');
   f.componentRef.setInput('summary',null);f.detectChanges();expect(f.nativeElement.textContent).not.toContain('₹0.00');
 });
});
