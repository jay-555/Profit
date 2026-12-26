import { dishForEnter, dishMatchesSearch, exactShortCodeMatch, rankSearchMatches } from './ticket-search';

const dish = (name: string, shortCode: string | null = null) => ({ name, shortCode });

describe('Ticket short-code search', () => {
  const paneer = dish('Paneer Tikka', 'PTK');
  const masala = dish('Paneer Butter Masala', 'PBM');
  const dal = dish('Dal Tadka', '12');
  const soup = dish('Tomato Soup');

  it('matches a name or a short code, ignoring case', () => {
    expect(dishMatchesSearch(paneer, 'tikka')).toBeTrue();
    expect(dishMatchesSearch(paneer, 'ptk')).toBeTrue();
    expect(dishMatchesSearch(paneer, 'PT')).toBeTrue();
    expect(dishMatchesSearch(dal, '12')).toBeTrue();
    expect(dishMatchesSearch(soup, 'ptk')).toBeFalse();
    expect(exactShortCodeMatch(paneer, 'ptk')).toBeTrue();
    expect(exactShortCodeMatch(paneer, 'pt')).toBeFalse();
  });

  it('lists an exact short-code match first', () => {
    const namedLikeCode = dish('PTK Platter', 'PLT');
    expect(rankSearchMatches([namedLikeCode, paneer, masala], 'ptk').map(d => d.name))
      .toEqual(['Paneer Tikka', 'PTK Platter']);
  });

  it('picks the exact code on Enter, or the only name match when no code is exact', () => {
    expect(dishForEnter([paneer, masala], 'ptk')).toBe(paneer);
    expect(dishForEnter([dal, soup], 'dal')).toBe(dal);
    expect(dishForEnter([paneer, masala], 'paneer')).toBeNull();
    expect(dishForEnter([paneer], 'pt')).toBeNull();
    expect(dishForEnter([paneer], '')).toBeNull();
  });
});
