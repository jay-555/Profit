import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {WaiterToolsDirective} from './waiter-tools.directive';

@Component({standalone:true,imports:[WaiterToolsDirective],template:`
 <section><div appWaiterTools style="position:sticky;top:0;height:60px"></div></section>`})
class Fixture {}

describe('Waiter shortcut clearance',()=>{
 it('tracks wrapping and releases sticky space for a short viewport',()=>{
  const fixture=TestBed.createComponent(Fixture);
  fixture.detectChanges();
  const tools:HTMLElement=fixture.nativeElement.querySelector('div');
  const page=tools.parentElement!;
  const clearance=()=>page.style.getPropertyValue('--waiter-clearance');
  expect(clearance()).toBe('72px');
  tools.style.height='100px';
  window.dispatchEvent(new Event('resize'));
  expect(clearance()).toBe('112px');
  tools.style.height='200vh';
  window.dispatchEvent(new Event('resize'));
  expect(tools.classList.contains('in-flow')).toBeTrue();
  expect(clearance()).toBe('12px');
  fixture.destroy();
  window.dispatchEvent(new Event('resize'));
  expect(clearance()).toBe('');
 });
});
