export interface DiningTable {
  id: string;
  label: string;
  seats: number;
}

export interface DiningArea {
  id: string;
  name: string;
  tables: DiningTable[];
}

export interface DiningFloor {
  areas: DiningArea[];
}

export function floorTotals(areas: DiningArea[]): { areas: number; tables: number; seats: number } {
  const tables = areas.reduce((count, area) => count + area.tables.length, 0);
  const seats = areas.reduce(
    (count, area) => count + area.tables.reduce((sum, table) => sum + table.seats, 0),
    0
  );
  return { areas: areas.length, tables, seats };
}

export function bulkPreview(start: number, end: number, seats: number): { tables: number; seats: number } | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || !Number.isInteger(seats)) {
    return null;
  }
  if (start < 1 || end < start || end - start + 1 > 100 || seats < 1 || seats > 99) {
    return null;
  }
  const tables = end - start + 1;
  return { tables, seats: tables * seats };
}
