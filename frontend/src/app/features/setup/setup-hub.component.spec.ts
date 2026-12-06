import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SetupHubComponent } from './setup-hub.component';

describe('SetupHubComponent', () => {
  it('shows only the five available configuration destinations', () => {
    TestBed.configureTestingModule({ imports: [SetupHubComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(SetupHubComponent);
    fixture.detectChanges();
    const links = Array.from(fixture.nativeElement.querySelectorAll('a.setup-card')) as HTMLAnchorElement[];
    expect(links.map(link => link.getAttribute('href'))).toEqual(['/setup/general', '/setup/outlets', '/setup/tables', '/setup/billing', '/menu/settings']);
    expect(links.map(link => link.querySelector('h3')?.textContent?.trim())).toEqual(['General Setup', 'Outlets', 'Tables & Areas', 'Billing & Payments', 'Menu Settings']);
  });
});
