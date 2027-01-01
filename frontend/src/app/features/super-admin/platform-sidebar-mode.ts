export type PlatformSidebarMode = 'full' | 'rail' | 'drawer';

/** Matches the demo desk: full labels, icon rail, then an off-canvas drawer. */
export function platformSidebarMode(width: number): PlatformSidebarMode {
  if (width <= 768) {
    return 'drawer';
  }

  if (width < 1440) {
    return 'rail';
  }

  return 'full';
}
