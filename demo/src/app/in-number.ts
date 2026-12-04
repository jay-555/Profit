import { registerLocaleData } from '@angular/common';
import localeEnIn from '@angular/common/locales/en-IN';

registerLocaleData(localeEnIn);

/** en-IN groups the last three digits, then pairs: 12,440 and 1,23,456. */
export const IN_LOCALE = 'en-IN';

const formats = new Map<string, Intl.NumberFormat>();

export function formatIn(value: number, minFraction = 0, maxFraction = minFraction): string {
  if (!Number.isFinite(value)) return '';
  const key = `${minFraction}:${maxFraction}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(IN_LOCALE, {
      useGrouping: true,
      minimumFractionDigits: minFraction,
      maximumFractionDigits: maxFraction,
    });
    formats.set(key, format);
  }
  return format.format(value);
}
