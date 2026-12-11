/**
 * Business-date helpers. A "business day" is a calendar day in Africa/Tunis,
 * whatever the device time zone. Relies on Intl time-zone support (Hermes on
 * Android and iOS supports it).
 */

export const BUSINESS_TIMEZONE = 'Africa/Tunis';

/** ISO calendar date "YYYY-MM-DD" in the business time zone. */
export type BusinessDate = string;

const isoPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function toBusinessDate(date: Date = new Date()): BusinessDate {
  const parts = isoPartsFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isBusinessDate(value: string): value is BusinessDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

/** Adds whole days to a business date (calendar arithmetic, no time zone drift). */
export function addDays(date: BusinessDate, days: number): BusinessDate {
  const [y, m, d] = date.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d + days));
  return probe.toISOString().slice(0, 10);
}

/** "vendredi 11 décembre 2026" */
export function formatBusinessDateFr(date: BusinessDate): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** "11/12/2026 14:05" in the business time zone. */
export function formatDateTimeFr(date: Date): string {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: BUSINESS_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
