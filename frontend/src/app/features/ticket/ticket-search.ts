/** A dish the ticket search can match by name or short code. */
export interface SearchableDish {
  name: string;
  shortCode?: string | null;
}

export function normalizeSearch(query: string): string {
  return query.trim().toLowerCase();
}

export function dishShortCode(dish: SearchableDish): string {
  return dish.shortCode?.trim().toLowerCase() ?? '';
}

/** Name search stays a substring match; a short code matches the same way so a typed code finds the dish. */
export function dishMatchesSearch(dish: SearchableDish, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  if (dish.name.toLowerCase().includes(q)) return true;
  const code = dishShortCode(dish);
  return !!code && code.includes(q);
}

export function exactShortCodeMatch(dish: SearchableDish, query: string): boolean {
  const q = normalizeSearch(query);
  const code = dishShortCode(dish);
  return !!q && !!code && code === q;
}

/** Matching dishes, with an exact short-code hit listed first. Relative order of the rest is kept. */
export function rankSearchMatches<T extends SearchableDish>(dishes: readonly T[], query: string): T[] {
  const q = normalizeSearch(query);
  if (!q) return [...dishes];
  return dishes
    .filter(d => dishMatchesSearch(d, q))
    .sort((a, b) => Number(exactShortCodeMatch(b, q)) - Number(exactShortCodeMatch(a, q)));
}

/**
 * Dish Enter should add: the top exact short-code match, otherwise the only name match.
 * A partial code with no exact hit is left for staff to tap.
 */
export function dishForEnter<T extends SearchableDish>(matches: readonly T[], query: string): T | null {
  const q = normalizeSearch(query);
  if (!q) return null;
  const exact = matches.find(d => exactShortCodeMatch(d, q));
  if (exact) return exact;
  const byName = matches.filter(d => d.name.toLowerCase().includes(q));
  return byName.length === 1 ? byName[0] : null;
}
