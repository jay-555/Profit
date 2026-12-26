import { Permission, ROLE_PERMISSIONS, WTR_RESERVED_PERMISSIONS } from './rbac.models';

// Compile-time check: reserved identifiers must not become active Permission values.
const noOverlap: Extract<typeof WTR_RESERVED_PERMISSIONS[number], Permission> extends never ? true : false = true;

describe('WTR reserved permission catalog', () => {
  it('keeps the five reserved identifiers distinct and outside active role grants', () => {
    expect(noOverlap).toBeTrue();
    expect(new Set(WTR_RESERVED_PERMISSIONS).size).toBe(5);
    for (const grants of Object.values(ROLE_PERMISSIONS)) {
      for (const key of WTR_RESERVED_PERMISSIONS) {
        expect(grants as readonly string[]).not.toContain(key);
      }
    }
  });
});
