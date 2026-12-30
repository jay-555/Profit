import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HeaderSlot, HeaderSlotDirective, InDeskHeaderDirective } from './header-slot';

@Component({
  standalone: true,
  imports: [HeaderSlotDirective, InDeskHeaderDirective],
  template: `<div id="slot" appHeaderSlot></div>
    <section id="page">@if (shown()) { <header appInDeskHeader><button type="button" (click)="taps = taps + 1">Orders {{ count() }}</button></header> }</section>`,
})
class Host { readonly shown = signal(true); readonly count = signal(5); taps = 0; }

describe('Desk header slot', () => {
  const setup = async (wide: boolean) => {
    TestBed.configureTestingModule({ imports: [Host] });
    TestBed.inject(HeaderSlot).wide.set(wide);
    const fixture = TestBed.createComponent(Host);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const where = () => el.querySelector('header')?.parentElement?.id ?? null;
    return { fixture, el, where };
  };

  it('moves the page header into the desk header, keeps it live, and takes it away with the page', async () => {
    const { fixture, el, where } = await setup(true);
    expect(where()).toBe('slot');
    fixture.componentInstance.count.set(7);
    await fixture.whenStable();
    el.querySelector('button')!.click();
    expect(el.querySelector('#slot button')?.textContent).toContain('Orders 7');
    expect(fixture.componentInstance.taps).toBe(1);
    fixture.componentInstance.shown.set(false);
    await fixture.whenStable();
    expect(el.querySelector('header')).toBeNull();
  });

  it('leaves the header in the page on a narrow screen, and follows the screen when it widens and narrows', async () => {
    const { fixture, where } = await setup(false);
    expect(where()).toBe('page');
    TestBed.inject(HeaderSlot).wide.set(true);
    await fixture.whenStable();
    expect(where()).toBe('slot');
    TestBed.inject(HeaderSlot).wide.set(false);
    await fixture.whenStable();
    expect(where()).toBe('page');
  });
});
