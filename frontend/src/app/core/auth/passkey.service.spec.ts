import { supabaseAuth } from '../config/supabase.client';
import { PasskeyService } from './passkey.service';

describe('PasskeyService', () => {
  const settings = (enabled: boolean) => new Response(JSON.stringify({ passkeys_enabled: enabled }), { status: 200 });

  beforeEach(() => {
    localStorage.removeItem('profit.passkey.asked.u1');
    spyOn(supabaseAuth, 'getSession').and.resolveTo({ data: { session: { user: { id: 'u1' } } as never }, error: null });
  });

  afterEach(() => localStorage.removeItem('profit.passkey.asked.u1'));

  it('offers nothing until passkeys are switched on for the project', async () => {
    spyOn(window, 'fetch').and.resolveTo(settings(false));
    const service = new PasskeyService();
    await service.offer();
    expect(await service.available()).toBeFalse();
    expect(service.offering()).toBeNull();
  });

  it('offers once per account on this browser', async () => {
    spyOn(window, 'fetch').and.resolveTo(settings(true));
    const service = new PasskeyService();
    await service.offer();
    expect(service.offering()).toBe('u1');
    service.settle();
    expect(service.offering()).toBeNull();
    await service.offer();
    expect(service.offering()).toBeNull();
  });
});
