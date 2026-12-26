import { businessError, cleanBusiness, readBusiness, validGstin } from './customer-business';

describe('Customer GST details', () => {
  const ok = { gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '12 MG Road, Pune' };

  it('accepts real GSTINs and refuses mistyped ones', () => {
    expect(validGstin('27AAPFU0939F1ZV')).toBeTrue();
    expect(validGstin('29AAGCB7383J1Z4')).toBeTrue();
    for (const wrong of ['27AAPFU0939F1ZW', '27AAPFU0993F1ZV', '27AAPFU0939F1Z', '27aapfu0939f1zv', '']) expect(validGstin(wrong)).withContext(wrong).toBeFalse();
  });
  it('tidies what staff type', () => {
    expect(cleanBusiness({ gstin: ' 27aapfu 0939f1zv ', name: ' Asha  Traders ', address: '12 MG Road\nPune' }))
      .toEqual({ gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '12 MG Road Pune' });
  });
  it('needs all three details, or none', () => {
    expect(businessError(ok)).toBe('');
    expect(businessError({ gstin: ' ', name: '', address: '' })).toBe('');
    expect(businessError({ ...ok, gstin: '' })).toContain('GSTIN');
    expect(businessError({ ...ok, name: ' ' })).toContain('business name');
    expect(businessError({ ...ok, address: 'Pune' })).toContain('business address');
    expect(businessError({ ...ok, name: 'a'.repeat(201) })).toContain('200');
  });
  it('treats a server without GST details as unsupported', () => {
    expect(readBusiness(undefined)).toBeNull();
    expect(readBusiness({ gstin: null, name: null, address: null })).toEqual({ gstin: null, name: null, address: null });
    expect(readBusiness({ gstin: 5, name: 'Asha', address: '' })).toEqual({ gstin: null, name: 'Asha', address: null });
  });
});
