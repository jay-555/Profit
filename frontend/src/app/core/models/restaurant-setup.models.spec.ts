import { buildSaveRestaurantSetup, deskPathAfterSetup, hoursArePaired } from './restaurant-setup.models';

describe('deskPathAfterSetup', () => {
  it('opens the desk for an owner who has not finished restaurant details', () => {
    expect(deskPathAfterSetup('owner', { isComplete: false })).toBe('/');
  });

  it('opens the desk for an owner who already finished restaurant details', () => {
    expect(deskPathAfterSetup('owner', { isComplete: true })).toBe('/');
  });

  it('opens the desk for other roles', () => {
    expect(deskPathAfterSetup('staff', { isComplete: false })).toBe('/');
  });
});

describe('hoursArePaired', () => {
  it('allows both times empty so the outlet stays open all day', () => {
    expect(hoursArePaired('', '')).toBeTrue();
  });

  it('rejects a window with only one time', () => {
    expect(hoursArePaired('09:00', '')).toBeFalse();
    expect(hoursArePaired('', '23:00')).toBeFalse();
  });

  it('accepts a window with both times', () => {
    expect(hoursArePaired('09:00', '23:00')).toBeTrue();
  });
});

describe('buildSaveRestaurantSetup', () => {
  it('drops blank optional fields and keeps a closure date', () => {
    const payload = buildSaveRestaurantSetup({
      tradingName: ' Amber House ',
      legalName: ' ',
      pan: 'abcde1234f',
      currency: '',
      timezone: '',
      city: ' Jaipur ',
      state: '',
      pincode: '',
      address: ' MI Road ',
      phone: ' ',
      outletName: ' Main hall ',
      gstNumber: '',
      fssaiNumber: '',
      gstScheme: 'composition',
      taxMode: 'exclusive',
      invoicePrefix: 'blr1',
      openTime: '09:00',
      closeTime: '23:00',
      closures: [{ closedOn: '2026-12-25', reason: null }]
    });

    expect(payload).toEqual({
      tradingName: 'Amber House',
      legalName: null,
      pan: 'ABCDE1234F',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      city: 'Jaipur',
      state: null,
      pincode: null,
      address: 'MI Road',
      phone: null,
      outletName: 'Main hall',
      gstNumber: null,
      fssaiNumber: null,
      gstScheme: 'composition',
      taxMode: 'exclusive',
      invoicePrefix: 'BLR1',
      openTime: '09:00',
      closeTime: '23:00',
      closures: [{ closedOn: '2026-12-25', reason: null }]
    });
  });
});
