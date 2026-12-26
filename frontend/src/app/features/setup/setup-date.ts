export function parseSetupDate(value: string): string | null {
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!parts) return null;

  const [, day, month, year] = parts;
  const iso = [year, month, day].join('-');
  const date = new Date(iso + 'T00:00:00Z');
  return year !== '0000' && Number.isFinite(date.getTime())
    && date.toISOString().slice(0, 10) === iso ? iso : null;
}

export function formatSetupDate(iso: string): string {
  return iso.split('-').reverse().join('/');
}
