import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TableQrService, TableQrSetup } from '../../core/tenant/table-qr.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { SLIP_PRINTER } from '../print-station/print-station.component';
import { TableQrSetupComponent } from './table-qr-setup.component';

describe('TableQrSetupComponent', () => {
  let fixture: ComponentFixture<TableQrSetupComponent>;
  let api: jasmine.SpyObj<TableQrService>;
  let confirm: jasmine.SpyObj<ConfirmService>;
  let printer: jasmine.Spy;
  const tables = [{ id: 't1', label: '1', seats: 4 }, { id: 't2', label: '2', seats: 4 }];
  const code = (tableId: string, token: string) => ({ tableId, token, createdAt: '2026-12-25T10:00:00Z' });
  const setup = (change: Partial<TableQrSetup> = {}): TableQrSetup =>
    ({ available: true, enabled: false, codes: [code('t1', 'token-one'), code('t2', 'token-two')], ...change });
  const button = (action: string) => fixture.nativeElement.querySelector(`[data-action="${action}"]`) as HTMLButtonElement;
  const text = () => fixture.nativeElement.textContent as string;

  async function show(loaded: TableQrSetup | Error = setup()) {
    if (loaded instanceof Error) api.get.and.rejectWith(loaded); else api.get.and.resolveTo(loaded);
    fixture = TestBed.createComponent(TableQrSetupComponent);
    fixture.componentRef.setInput('outletId', 'o1');
    fixture.componentRef.setInput('outletName', 'Main');
    fixture.componentRef.setInput('areas', [{ id: 'a1', name: 'Hall', tables }]);
    await settle();
  }
  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }
  async function untilDrawn() {
    for (let tries = 0; tries < 50 && !fixture.componentInstance.image(); tries++) {
      fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    fixture.detectChanges();
  }

  beforeEach(() => {
    api = jasmine.createSpyObj('TableQrService', ['get', 'setEnabled', 'createMissingCodes', 'replaceCode']);
    confirm = jasmine.createSpyObj('ConfirmService', ['ask']);
    printer = jasmine.createSpy('printer').and.resolveTo('printed');
    TestBed.configureTestingModule({
      imports: [TableQrSetupComponent],
      providers: [
        { provide: TableQrService, useValue: api },
        { provide: ConfirmService, useValue: confirm },
        { provide: SLIP_PRINTER, useValue: printer },
        { provide: OutletSelectionService, useValue: { registerBlocker: () => () => undefined } }
      ]
    });
  });

  it('shows the switch as saved and turns ordering on', async () => {
    await show();
    const checkbox = button('qr-enabled') as unknown as HTMLInputElement;
    expect(checkbox.checked).toBeFalse();
    api.setEnabled.and.resolveTo(setup({ enabled: true }));
    checkbox.click();
    await settle();
    expect(api.setEnabled).toHaveBeenCalledOnceWith('o1', true);
    expect(checkbox.checked).toBeTrue();
  });

  it('puts the switch back and explains when saving fails', async () => {
    await show();
    api.setEnabled.and.rejectWith(new HttpErrorResponse({ status: 503, error: { detail: 'QR ordering needs a database update.' } }));
    const checkbox = button('qr-enabled') as unknown as HTMLInputElement;
    checkbox.click();
    await settle();
    expect(checkbox.checked).toBeFalse();
    expect(text()).toContain('QR ordering needs a database update.');
  });

  it('says a database update is needed and offers no actions', async () => {
    await show(setup({ available: false, codes: [] }));
    expect(text()).toContain('needs a database update');
    expect(button('print-qr')).toBeNull();
    expect(button('qr-enabled')).toBeNull();
  });

  it('offers a retry when loading fails', async () => {
    await show(new Error('Offline'));
    expect(text()).toContain('Offline');
    api.get.and.resolveTo(setup());
    button('retry-qr').click();
    await settle();
    expect(button('print-qr')).not.toBeNull();
  });

  it('warns when guest phones cannot open the address', async () => {
    await show();
    // Tests run on localhost.
    expect(text()).toContain('phones cannot open this address');
  });

  it('creates missing codes before printing every table', async () => {
    await show(setup({ codes: [code('t1', 'token-one')] }));
    api.createMissingCodes.and.resolveTo(setup());
    await fixture.componentInstance.printAll();
    expect(api.createMissingCodes).toHaveBeenCalledOnceWith('o1');
    const page = new DOMParser().parseFromString(printer.calls.mostRecent().args[0], 'text/html');
    expect(Array.from(page.querySelectorAll('h1')).map(h => h.textContent)).toEqual(['Table 1', 'Table 2']);
  });

  it('does not print when the missing codes could not be created', async () => {
    await show(setup({ codes: [] }));
    api.createMissingCodes.and.rejectWith(new Error('Offline'));
    await fixture.componentInstance.printAll();
    expect(printer).not.toHaveBeenCalled();
    expect(fixture.componentInstance.error()).toBe('Offline');
  });

  it('shows and prints the code of one table', async () => {
    await show();
    await fixture.componentInstance.openTable(tables[1]);
    await untilDrawn();
    expect(text()).toContain('/q/token-two');
    expect(api.createMissingCodes).not.toHaveBeenCalled();
    await fixture.componentInstance.printOne();
    const html = printer.calls.mostRecent().args[0] as string;
    expect(html).toContain('Table 2');
    expect(html).not.toContain('Table 1');
  });

  it('replaces a code only after confirmation', async () => {
    await show();
    await fixture.componentInstance.openTable(tables[0]);
    await untilDrawn();
    confirm.ask.and.resolveTo(false);
    await fixture.componentInstance.replace();
    expect(api.replaceCode).not.toHaveBeenCalled();

    confirm.ask.and.resolveTo(true);
    api.replaceCode.and.resolveTo(setup({ codes: [code('t1', 'token-new'), code('t2', 'token-two')] }));
    await fixture.componentInstance.replace();
    await settle();
    expect(api.replaceCode).toHaveBeenCalledOnceWith('o1', 't1');
    expect(text()).toContain('/q/token-new');
  });
});
