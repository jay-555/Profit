import { platformSidebarMode } from './platform-sidebar-mode';

describe('platformSidebarMode', () => {
  it('keeps full labels on a wide desk', () => {
    expect(platformSidebarMode(1440)).toBe('full');
  });

  it('collapses to the icon rail between tablet and desktop', () => {
    expect(platformSidebarMode(1024)).toBe('rail');
    expect(platformSidebarMode(1439)).toBe('rail');
  });

  it('uses the slide-over drawer on a narrow screen', () => {
    expect(platformSidebarMode(768)).toBe('drawer');
    expect(platformSidebarMode(390)).toBe('drawer');
  });
});
