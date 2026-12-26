import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CustomDish } from '../orders/order-customization';
import { SendQueueListComponent } from './send-queue-banner.component';
import { QueuedSend } from './send-queue';
import { lineFor } from './ticket-cart';

const dish = { id: 'd1', name: 'Dal Tadka', categoryId: 'c', price: 100, available: true, variants: [], groups: [] } as unknown as CustomDish;
const entry = (id: string, extra: Partial<QueuedSend> = {}): QueuedSend => ({
  id, session: 's', table: '', label: 'T4', cart: { lines: [lineFor(dish, null, [], 2)], roundId: id }, print: true,
  queuedAt: '2026-12-20T10:00:00Z', status: 'waiting', message: '', ...extra,
});

describe('Send queue list', () => {
  let fixture: ComponentFixture<SendQueueListComponent>;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim() === label);
  function show(entries: QueuedSend[], extra: Record<string, unknown> = {}) {
    fixture = TestBed.createComponent(SendQueueListComponent);
    fixture.componentRef.setInput('entries', entries);
    for (const [k, v] of Object.entries(extra)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
  }

  it('shows nothing when nothing is saved', () => {
    show([]);
    expect(text().trim()).toBe('');
  });

  it('shows what is waiting, for which table, and that nothing is lost while offline', () => {
    show([entry('r1')], { online: false });
    expect(text()).toContain('Waiting to send');
    expect(text()).toContain('T4');
    expect(text()).toContain('2 × Dal Tadka');
    expect(text()).toContain('Waiting');
    expect(text()).toContain('Nothing is lost');
    expect(button('Send now')).toBeTruthy();
  });

  it('shows Sending while a saved send is going out', () => {
    show([entry('r1')], { sendingId: 'r1' });
    expect(text()).toContain('Sending…');
  });

  it('shows why a send was refused and offers the choices', () => {
    show([entry('r1', { status: 'needs_attention', message: 'A price changed while you were ordering.' })], { canPutBack: true });
    expect(text()).toContain('Needs your attention');
    expect(text()).toContain('Not sent');
    expect(text()).toContain('A price changed');
    expect(button('Try again')).toBeTruthy();
    expect(button('Put back in cart')).toBeTruthy();
    expect(button('Discard')).toBeTruthy();
    expect(button('Send now')).toBeUndefined();
  });

  it('leaves out Put back in cart away from the table', () => {
    show([entry('r1', { status: 'needs_attention', message: 'x' })]);
    expect(button('Put back in cart')).toBeUndefined();
  });

  it('tells staff to sign in again when the login ended', () => {
    show([entry('r1')], { signInNeeded: true });
    expect(text()).toContain('Sign in again');
  });

  it('tells the parent what staff chose', () => {
    show([entry('r1', { status: 'needs_attention', message: 'x' })], { canPutBack: true });
    const got: string[] = [];
    fixture.componentInstance.retry.subscribe(v => got.push('retry:' + v));
    fixture.componentInstance.discard.subscribe(v => got.push('discard:' + v));
    fixture.componentInstance.putBack.subscribe(v => got.push('back:' + v));
    button('Try again')!.click(); button('Discard')!.click(); button('Put back in cart')!.click();
    expect(got).toEqual(['retry:r1', 'discard:r1', 'back:r1']);
  });
});
