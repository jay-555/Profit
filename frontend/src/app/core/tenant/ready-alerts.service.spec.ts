import { readyMessage } from './ready-alerts.service';

describe('readyMessage', () => {
  it('names the station, order and first dishes', () => {
    expect(readyMessage({ stationName: 'Grill' }, {
      orderId: '1483c546-0000-0000-0000-000000000000',
      lines: [{ itemName: 'Paneer', quantity: 2 }, { itemName: 'Naan', quantity: 4 }, { itemName: 'Lassi', quantity: 1 }]
    })).toBe('Ready to serve from Grill · order 1483c546: 2 × Paneer, 4 × Naan and 1 more');
  });
  it('still reads well when ticket details are unavailable', () => {
    expect(readyMessage({ stationName: 'Bar' }, null)).toBe('Ready to serve from Bar');
  });
});
