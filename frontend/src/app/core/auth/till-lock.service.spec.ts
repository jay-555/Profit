import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';
import { TillLockService } from './till-lock.service';
import { TILL_ACTIVE_KEY, TILL_RESUME_KEY, TillService } from './till.service';

describe('Till lock', () => {
  const clear = () => { localStorage.removeItem(TILL_ACTIVE_KEY); localStorage.removeItem(TILL_RESUME_KEY); };
  beforeEach(clear);
  afterEach(() => { TestBed.resetTestingModule(); clear(); });

  function setup(url: string, idleFor: number, till = true) {
    localStorage.setItem(TILL_ACTIVE_KEY, String(Date.now() - idleFor * 60_000));
    const logout = jasmine.createSpy('logout').and.resolveTo(undefined);
    TestBed.configureTestingModule({ providers: [
      { provide: AuthService, useValue: { isAuthenticated: signal(true), logout } },
      { provide: TillService, useValue: { till: signal(till ? { id: 't1', idleMinutes: 5 } : null) } },
      { provide: Router, useValue: { url } }
    ] });
    const service = TestBed.inject(TillLockService);
    TestBed.tick();
    return { service, logout };
  }

  it('locks an idle till and remembers the open order', () => {
    const { logout } = setup('/ticket/session/s1?outlet=main', 6);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(TILL_RESUME_KEY)).toBe('/ticket/session/s1?outlet=main');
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
