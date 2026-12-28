import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SignInHistoryComponent } from './sign-in-history.component';

describe('SignInHistoryComponent', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve));
  const entry = (kind: string, memberId = 'm1', name = 'Asha') =>
    ({ at: '2026-12-26T10:00:00Z', memberId, name, kind, method: 'till', device: 'Front desk', outlet: 'Main hall', by: null });

  function open() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(SignInHistoryComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    return { fixture, http };
  }

  it('lists what happened in plain words and narrows to one person', async () => {
    const { fixture, http } = open();
    http.expectOne('/api/sign-ins').flush([entry('signed_in'), entry('locked', 'm2', 'Ravi')]);
    await settle();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Asha · Signed in');
    expect(text).toContain('Ravi · PIN locked after wrong tries');
    expect(text).toContain('Till · Front desk · Main hall');
    expect(fixture.nativeElement.querySelectorAll('article.warn').length).toBe(1);

    void fixture.componentInstance.choose('m2');
    http.expectOne('/api/sign-ins?memberId=m2').flush([entry('wrong_pin', 'm2', 'Ravi')]);
    await settle();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Ravi · Wrong PIN');
    // The list of people stays complete while one is selected.
    expect(fixture.componentInstance.people().map(p => p.name)).toEqual(['Asha', 'Ravi']);
    http.verify();
  });

  it('says why the history could not load', async () => {
    const { fixture, http } = open();
    http.expectOne('/api/sign-ins').flush({ detail: 'Not allowed here.' }, { status: 403, statusText: 'Forbidden' });
    await settle();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('Not allowed here.');
  });
});
