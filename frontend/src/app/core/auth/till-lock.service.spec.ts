import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { AuthService } from './auth.service';
import { SharedDeviceService } from './shared-device.service';
import { TillLockService } from './till-lock.service';
import { TILL_ACTIVE_KEY, TILL_RESUME_KEY, TillService } from './till.service';

describe('Till lock', () => {
  const clear = () => { localStorage.removeItem(TILL_ACTIVE_KEY); localStorage.removeItem(TILL_RESUME_KEY); };
  beforeEach(clear);
  afterEach(() => { TestBed.resetTestingModule(); clear(); });

  function setup(url: string, idleFor: number, till = true, shared: boolean | null = null, staff = true) {
    localStorage.setItem(TILL_ACTIVE_KEY, String(Date.now() - idleFor * 60_000));
    const events = new Subject<unknown>();
    const logout = jasmine.createSpy('logout').and.resolveTo(undefined);
    TestBed.configureTestingModule({ providers: [
      { provide: AuthService, useValue: { isAuthenticated: signal(true), isStaffSession: signal(staff), logout } },
      { provide: TillService, useValue: { till: signal(till ? { id: 't1', idleMinutes: 5 } : null) } },
      { provide: SharedDeviceService, useValue: { shared: signal(shared) } },
      { provide: Router, useValue: { url, events } }
    ] });
    const service = TestBed.inject(TillLockService);
    TestBed.tick();
    return { service, logout, events };
  }

  it('locks an idle till and remembers the open order', () => {
    const { logout } = setup('/ticket/session/s1?outlet=main', 6);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(TILL_RESUME_KEY)).toBe('/ticket/session/s1?outlet=main');
  });

  it('locks a shared computer that is not a till, without reopening the screen for the next person', () => {
    const { logout } = setup('/ticket/session/s1?outlet=main', 6, false, true);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(TILL_RESUME_KEY)).toBeNull();
  });

  it('leaves someone alone on their own device, and an email sign-in anywhere but a till', async () => {
    const own = setup('/live-tables', 60, false, false);
    await own.service.check();
    expect(own.logout).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const email = setup('/live-tables', 60, false, true, false);
    await email.service.check();
    expect(email.logout).not.toHaveBeenCalled();
  });

  it('stays open while someone is using it', async () => {
    const { service, logout } = setup('/live-tables', 4);
    await service.check();
    expect(logout).not.toHaveBeenCalled();
  });

  it('never locks the kitchen screen', async () => {
    const { service, logout } = setup('/kitchen', 60);
    await service.check();
    expect(logout).not.toHaveBeenCalled();
  });

  it('locks when someone walks from an idle kitchen screen to another one, even after touching it', () => {
    const { logout, events } = setup('/kitchen', 60);
    window.dispatchEvent(new Event('pointerdown'));
    events.next(new NavigationStart(1, '/print-station'));
    expect(logout).not.toHaveBeenCalled();
    events.next(new NavigationStart(2, '/live-tables'));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('lets someone who is using the kitchen screen move on', () => {
    const { logout, events } = setup('/kitchen', 1);
    events.next(new NavigationStart(1, '/live-tables'));
    expect(logout).not.toHaveBeenCalled();
  });

  it('leaves a computer that is not a till alone', () => {
    const { logout } = setup('/live-tables', 60, false);
    expect(logout).not.toHaveBeenCalled();
  });

  it('switches user on request without keeping a settings page', async () => {
    const { service, logout } = setup('/members', 0);
    await service.lock();
    expect(logout).toHaveBeenCalled();
    expect(localStorage.getItem(TILL_RESUME_KEY)).toBeNull();
  });
});
