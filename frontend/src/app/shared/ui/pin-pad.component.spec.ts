import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NewPinComponent } from './new-pin.component';
import { PinPadComponent } from './pin-pad.component';

const press = (fixture: ComponentFixture<unknown>, keys: string) => {
  for (const key of keys) {
    ([...(fixture.nativeElement as HTMLElement).querySelectorAll('.keys button')].find(b => b.textContent?.trim() === key) as HTMLButtonElement).click();
    fixture.detectChanges();
  }
};

describe('PinPadComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(PinPadComponent);
    fixture.componentRef.setInput('label', 'PIN');
    fixture.componentRef.setInput('digits', 4);
    fixture.componentRef.setInput('exact', true);
    const done: string[] = [];
    fixture.componentInstance.complete.subscribe(pin => done.push(pin));
    fixture.detectChanges();
    return { fixture, done, box: fixture.nativeElement.querySelector('input') as HTMLInputElement };
  }
  const type = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

  it('is not a password field, and never holds the PIN where a browser could save it', () => {
    const { fixture, box } = setup();
    press(fixture, '048');
    expect(box.type).toBe('text');
    expect(box.readOnly).toBeTrue();
    expect(box.autocomplete).toBe('off');
    expect(box.value).toBe('●●●○');
  });

  it('reports the last digit once and ignores more', () => {
    const { fixture, done } = setup();
    press(fixture, '04829');
    expect(done).toEqual(['0482']);
  });

  it('takes number keys and Backspace from a keyboard, and nothing else', () => {
    const { fixture, done, box } = setup();
    for (const key of ['4', 'a', '8', '9', 'Backspace', '2']) type(box, key);
    type(box, '1', { ctrlKey: true });
    expect(fixture.componentInstance.value()).toBe('482');
    type(box, '0');
    expect(done).toEqual(['4820']);
  });

  it('does nothing while disabled', () => {
    const { fixture, box } = setup();
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    type(box, '4');
    expect(fixture.componentInstance.value()).toBe('');
  });
});

describe('NewPinComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(NewPinComponent);
    fixture.componentRef.setInput('digits', 4);
    const chosen: string[] = [];
    fixture.componentInstance.chosen.subscribe(pin => chosen.push(pin));
    fixture.detectChanges();
    return { fixture, chosen, text: () => fixture.nativeElement.textContent as string };
  }

  it('wants the same PIN twice', () => {
    const { fixture, chosen, text } = setup();
    expect(text()).toContain('Choose your own 4-digit PIN');
    press(fixture, '4829');
    expect(text()).toContain('again');
    expect(chosen).toEqual([]);
    press(fixture, '4829');
    expect(chosen).toEqual(['4829']);
  });

  it('starts over when the two differ', () => {
    const { fixture, chosen, text } = setup();
    press(fixture, '48294820');
    expect(chosen).toEqual([]);
    expect(text()).toContain("don't match");
    press(fixture, '59375937');
    expect(chosen).toEqual(['5937']);
  });
});
