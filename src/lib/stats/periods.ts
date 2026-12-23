/**
 * Statistics periods. Every date is an Africa/Tunis business date
 * ("YYYY-MM-DD"); arithmetic is done on calendar days, never on device time.
 *
 * - day: one day; compared with the day before.
 * - week: Monday to Sunday (French convention); compared with the same days of
 *   the week before.
 * - month: calendar month; compared with the same days of the month before.
 * - custom: any range of 1 to 366 days; compared with the period of the same
 *   length just before.
 * A period that contains today stops at today (no future days).
 */
import { addDays, isBusinessDate, type BusinessDate } from '@/lib/dates';

export type PeriodKind = 'day' | 'week' | 'month' | 'custom';

export type Period = {
  kind: PeriodKind;
  from: BusinessDate;
  to: BusinessDate;
  /** Comparison period, or null to let the server use the same length just before. */
  previous: { from: BusinessDate; to: BusinessDate } | null;
};

export const MAX_PERIOD_DAYS = 366;

export const PERIOD_KINDS: { kind: PeriodKind; label: string }[] = [
  { kind: 'day', label: 'Aujourd’hui' },
  { kind: 'week', label: 'Cette semaine' },
  { kind: 'month', label: 'Ce mois' },
  { kind: 'custom', label: 'Période personnalisée' },
];

const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];
const MONTHS_SHORT = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];
const WEEKDAYS_SHORT = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];

function parts(date: BusinessDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

function iso(y: number, m: number, d: number): BusinessDate {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

/** Number of days from `from` to `to`, both included. */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  const [y1, m1, d1] = parts(from);
  const [y2, m2, d2] = parts(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: BusinessDate): number {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Monday of the week containing `date`. */
export function startOfWeek(date: BusinessDate): BusinessDate {
  return addDays(date, -((weekday(date) + 6) % 7));
}

export function startOfMonth(date: BusinessDate): BusinessDate {
  const [y, m] = parts(date);
  return iso(y, m, 1);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function minDate(a: BusinessDate, b: BusinessDate): BusinessDate {
  return a < b ? a : b;
}

/** The period of `kind` that contains `anchor`, cut at `today`. */
export function periodContaining(
  kind: Exclude<PeriodKind, 'custom'>,
  anchor: BusinessDate,
  today: BusinessDate,
): Period {
  if (kind === 'day') {
    return { kind, from: anchor, to: anchor, previous: { from: addDays(anchor, -1), to: addDays(anchor, -1) } };
  }
  if (kind === 'week') {
    const from = startOfWeek(anchor);
    const to = minDate(addDays(from, 6), today);
    return { kind, from, to, previous: { from: addDays(from, -7), to: addDays(to, -7) } };
  }
  const from = startOfMonth(anchor);
  const [y, m] = parts(from);
  const to = minDate(iso(y, m, daysInMonth(y, m)), today);
  // Same days of the previous month (1–11 Dec → 1–11 Nov; 1–31 Mar → 1–28/29 Feb).
  const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const lastDay = Math.min(parts(to)[2], daysInMonth(py, pm));
  return { kind, from, to, previous: { from: iso(py, pm, 1), to: iso(py, pm, lastDay) } };
}

export function customPeriod(from: BusinessDate, to: BusinessDate): Period {
  return { kind: 'custom', from, to, previous: null };
}

/** The period before (-1) or after (+1) of the same kind. Custom ranges move by their length. */
export function shiftPeriod(period: Period, direction: -1 | 1, today: BusinessDate): Period {
  if (period.kind === 'custom') {
    const length = daysBetween(period.from, period.to);
    return customPeriod(addDays(period.from, direction * length), addDays(period.to, direction * length));
  }
  if (period.kind === 'day') return periodContaining('day', addDays(period.from, direction), today);
  if (period.kind === 'week') return periodContaining('week', addDays(period.from, direction * 7), today);
  const [y, m] = parts(period.from);
  const target = direction === 1 ? iso(y, m + 1, 1) : iso(y, m - 1, 1);
  return periodContaining('month', target, today);
}

/** No navigation into the future. */
export function canGoNext(period: Period, today: BusinessDate): boolean {
  return period.to < today;
}

export function isCurrent(period: Period, today: BusinessDate): boolean {
  return period.from <= today && today <= period.to;
}

export function formatDayShort(date: BusinessDate): string {
  const [y, m, d] = parts(date);
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

/** "12/12" style label for chart axes. */
export function formatDayMonth(date: BusinessDate): string {
  const [, m, d] = parts(date);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

export function weekdayShort(date: BusinessDate): string {
  return WEEKDAYS_SHORT[weekday(date)];
}

export function monthLabel(date: BusinessDate): string {
  const [y, m] = parts(date);
  return `${MONTHS[m - 1]} ${y}`;
}

export function monthShortLabel(date: BusinessDate): string {
  return MONTHS_SHORT[parts(date)[1] - 1];
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Title shown between the ‹ › arrows. */
export function periodTitle(period: Period, today: BusinessDate): string {
  if (period.kind === 'day') {
    if (period.from === today) return 'Aujourd’hui';
    if (period.from === addDays(today, -1)) return 'Hier';
    return capitalize(`${weekdayShort(period.from)} ${formatDayShort(period.from)}`);
  }
  if (period.kind === 'week') {
    if (isCurrent(period, today)) return 'Cette semaine';
    if (period.to === addDays(startOfWeek(today), -1)) return 'Semaine dernière';
    return `Semaine du ${formatDayShort(period.from)}`;
  }
  if (period.kind === 'month') {
    return isCurrent(period, today) ? 'Ce mois-ci' : capitalize(monthLabel(period.from));
  }
  return period.from === period.to
    ? formatDayShort(period.from)
    : `${formatDayShort(period.from)} – ${formatDayShort(period.to)}`;
}

/** Exact dates under the title: "Du 7 déc. 2026 au 11 déc. 2026 (en cours)". */
export function periodRangeLabel(period: Period, today: BusinessDate): string {
  const ongoing = isCurrent(period, today) && period.kind !== 'day' ? ' (en cours)' : '';
  if (period.from === period.to) return `${formatDayShort(period.from)}${ongoing}`;
  return `Du ${formatDayShort(period.from)} au ${formatDayShort(period.to)}${ongoing}`;
}

/** "vs hier", "vs la semaine dernière (mêmes jours)", … */
export function comparisonLabel(period: Period): string {
  switch (period.kind) {
    case 'day':
      return 'vs veille';
    case 'week':
      return 'vs semaine précédente';
    case 'month':
      return 'vs mois précédent';
    default:
      return 'vs période précédente';
  }
}

/** Name of the comparison period, shown before its revenue. */
export function previousLabel(period: Period): string {
  switch (period.kind) {
    case 'day':
      return 'Veille';
    case 'week':
      return 'Semaine précédente (mêmes jours)';
    case 'month':
      return 'Mois précédent (mêmes jours)';
    default:
      return 'Période précédente';
  }
}

// ---- custom range input ----------------------------------------------------

/** Parses "11/12/2026" (also "11-12-2026", "11.12.2026", "1/2/2026") into a business date. */
export function parseFrDate(input: string): BusinessDate | null {
  const match = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(input);
  if (!match) return null;
  const value = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return isBusinessDate(value) ? value : null;
}

export function formatFrDate(date: BusinessDate): string {
  const [y, m, d] = parts(date);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

export type RangeResult = { ok: true; period: Period } | { ok: false; error: string };

export function validateRange(fromText: string, toText: string, today: BusinessDate): RangeResult {
  const from = parseFrDate(fromText);
  if (!from) return { ok: false, error: 'Date de début invalide. Format : JJ/MM/AAAA.' };
  const to = parseFrDate(toText);
  if (!to) return { ok: false, error: 'Date de fin invalide. Format : JJ/MM/AAAA.' };
  if (from > to) return { ok: false, error: 'La date de début doit précéder la date de fin.' };
  if (to > today) return { ok: false, error: 'La date de fin ne peut pas être dans le futur.' };
  if (daysBetween(from, to) > MAX_PERIOD_DAYS) {
    return { ok: false, error: `Période trop longue : ${MAX_PERIOD_DAYS} jours au maximum.` };
  }
  return { ok: true, period: customPeriod(from, to) };
}

/** Last `days` days up to today, e.g. 7 or 30. */
export function lastDays(days: number, today: BusinessDate): Period {
  return customPeriod(addDays(today, -(days - 1)), today);
}
