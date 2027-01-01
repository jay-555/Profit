import { guestLink, opensOnGuestPhones, qrImage, qrSheetHtml } from './table-qr-sheet';

describe('table QR sheet', () => {
  it('builds the guest link from the address and token', () => {
    expect(guestLink('https://pos.example.com', 'abc_-1')).toBe('https://pos.example.com/q/abc_-1');
  });

  it('knows which addresses a guest phone cannot open', () => {
    for (const origin of ['http://localhost:4200', 'http://127.0.0.1:4200', 'http://[::1]:4200']) expect(opensOnGuestPhones(origin)).withContext(origin).toBeFalse();
    for (const origin of ['https://pos.example.com', 'http://192.168.1.20:4200']) expect(opensOnGuestPhones(origin)).withContext(origin).toBeTrue();
  });

  it('draws a different image for each link', async () => {
    const [first, second] = await Promise.all([qrImage('https://pos.example.com/q/a'), qrImage('https://pos.example.com/q/b')]);
    expect(first).toMatch(/^data:image\/svg\+xml/);
    expect(first).not.toBe(second);
  });

  it('prints one card for each table and escapes names', async () => {
    const html = await qrSheetHtml('Main <Hall>', [
      { area: 'Roof & Bar', table: '1', link: 'https://pos.example.com/q/a' },
      { area: 'Garden', table: '<b>2</b>', link: 'https://pos.example.com/q/b' }
    ]);
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(Array.from(page.querySelectorAll('h1')).map(h => h.textContent)).toEqual(['Table 1', 'Table <b>2</b>']);
    expect(page.querySelectorAll('img').length).toBe(2);
    expect(page.querySelector('.outlet')?.textContent).toBe('Main <Hall>');
    expect(page.querySelector('.area')?.textContent).toBe('Roof & Bar');
  });
});
