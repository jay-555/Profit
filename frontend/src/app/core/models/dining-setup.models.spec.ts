import { bulkPreview, floorTotals } from './dining-setup.models';

describe('floorTotals', () => {
  it('counts areas, tables, and seats', () => {
    expect(floorTotals([
      { id: 'a', name: 'Ground Floor', tables: [{ id: '1', label: '1', seats: 4 }, { id: '2', label: '2', seats: 6 }] },
      { id: 'b', name: 'Rooftop', tables: [] }
    ])).toEqual({ areas: 2, tables: 2, seats: 10 });
  });
});

describe('bulkPreview', () => {
  it('counts a complete range before any table is created', () => {
    expect(bulkPreview(1, 12, 4)).toEqual({ tables: 12, seats: 48 });
  });

  it('rejects a range that ends before it starts', () => {
    expect(bulkPreview(8, 3, 4)).toBeNull();
  });
});
