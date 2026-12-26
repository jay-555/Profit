import { hideInstallFromGuests, isGuestPage } from './guest-page';

describe('guest page', () => {
  const page = () => {
    const doc = document.implementation.createHTMLDocument();
    doc.head.innerHTML = '<link rel="manifest" data-install><link rel="apple-touch-icon" data-install><link rel="icon">';
    return doc;
  };

  it('knows a table QR menu from staff screens', () => {
    expect(isGuestPage('/q/abc123')).toBeTrue();
    for (const path of ['/', '/open', '/login', '/queue']) expect(isGuestPage(path)).toBeFalse();
  });

  it('takes the install links away from a guest only', () => {
    const guest = page(), staff = page();
    hideInstallFromGuests(guest, '/q/abc123');
    hideInstallFromGuests(staff, '/login');
    expect([...guest.head.querySelectorAll('link')].map(l => l.rel)).toEqual(['icon']);
    expect(staff.head.querySelectorAll('link').length).toBe(3);
  });
});
