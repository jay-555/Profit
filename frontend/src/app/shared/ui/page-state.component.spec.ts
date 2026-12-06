import { TestBed } from '@angular/core/testing';
import { PageStateComponent } from './page-state.component';
describe('PageStateComponent', () => {
  it('announces loading and hides actions', () => {
    const fixture = TestBed.createComponent(PageStateComponent);
    fixture.componentRef.setInput('kind','loading');
    fixture.componentRef.setInput('heading','Loading');
    fixture.componentRef.setInput('actionLabel','Retry');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('Loading');
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });
  it('announces errors and emits retry', () => {
    const fixture = TestBed.createComponent(PageStateComponent);
    fixture.componentRef.setInput('kind','error');
    fixture.componentRef.setInput('heading','Failed');
    fixture.componentRef.setInput('actionLabel','Retry');
    const action = jasmine.createSpy('action');
    fixture.componentInstance.action.subscribe(action);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('Failed');
    fixture.nativeElement.querySelector('button').click();
    expect(action).toHaveBeenCalledTimes(1);
  });
  it('renders empty state without an unauthorized action', () => {
    const fixture = TestBed.createComponent(PageStateComponent);
    fixture.componentRef.setInput('kind','empty');
    fixture.componentRef.setInput('heading','No dishes');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('No dishes');
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });
});
