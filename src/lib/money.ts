/**
 * Money helpers. All amounts are integer millimes (1 DT = 1000 millimes).
 * Never use floating-point arithmetic for money: parsing works on strings and
 * every result is checked to be a safe integer.
 */

export type Millimes = number;

export const MILLIMES_PER_DINAR = 1000;
export const CURRENCY_LABEL = 'DT';

/** What is displayed in place of a cost nobody recorded. */
export const UNKNOWN_COST = 'Inconnu';

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function assertMillimes(value: number): asserts value is Millimes {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`Montant invalide : ${value} n'est pas un nombre entier de millimes.`);
  }
}

/**
 * Parses a dinar amount typed by the user ("1.500", "1,5", "2", "12.250 DT")
 * into integer millimes. Returns null when the input is not a valid,
 * non-negative amount with at most 3 decimals.
 */
export function parseDinarsToMillimes(input: string): Millimes | null {
  const cleaned = input
    .trim()
    .replace(/\s*(dt|tnd)\s*$/i, '')
    .replace(/\s/g, '')
    .replace(',', '.');
  const match = /^(\d{1,9})(?:\.(\d{0,3}))?$/.exec(cleaned);
  if (!match) return null;
  const dinars = Number(match[1]);
  const decimals = (match[2] ?? '').padEnd(3, '0');
  const millimes = dinars * MILLIMES_PER_DINAR + Number(decimals);
  return Number.isSafeInteger(millimes) ? millimes : null;
}

/** Formats millimes as "1 234.500 DT" (3 decimals, space as thousands separator). */
export function formatMillimes(value: Millimes, options: { withCurrency?: boolean } = {}): string {
  assertMillimes(value);
  const { withCurrency = true } = options;
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const dinars = Math.floor(abs / MILLIMES_PER_DINAR);
  const rest = abs % MILLIMES_PER_DINAR;
  const grouped = String(dinars).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const text = `${sign}${grouped}.${String(rest).padStart(3, '0')}`;
  return withCurrency ? `${text} ${CURRENCY_LABEL}` : text;
}

/**
 * A purchase cost of which a part may be unknown: "3.500 DT" when all of it is
 * known, "3.500 DT (connu)" when only a part is, "Inconnu" when none is.
 * An unknown cost is never written as zero.
 */
export function formatKnownCost(known: Millimes, hasUnknown: boolean): string {
  if (!hasUnknown) return formatMillimes(known);
  return known > 0 ? `${formatMillimes(known)} (connu)` : UNKNOWN_COST;
}

/** Line total = quantity × unit price, both integers. */
export function lineTotal(quantity: number, unitPriceMillimes: Millimes): Millimes {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new MoneyError('La quantité doit être un entier strictement positif.');
  }
  assertMillimes(unitPriceMillimes);
  if (unitPriceMillimes < 0) throw new MoneyError('Le prix ne peut pas être négatif.');
  const total = quantity * unitPriceMillimes;
  assertMillimes(total);
  return total;
}

export function sumMillimes(values: readonly Millimes[]): Millimes {
  let total = 0;
  for (const v of values) {
    assertMillimes(v);
    total += v;
  }
  assertMillimes(total);
  return total;
}

/**
 * Share of `part` in `total`, in basis points (1 % = 100 bp), rounded half up.
 * Integer-only so percentages stay consistent with millimes. 0 when total is 0.
 */
export function shareBasisPoints(part: Millimes, total: Millimes): number {
  assertMillimes(part);
  assertMillimes(total);
  if (total <= 0 || part <= 0) return 0;
  return Math.floor((part * 10000 * 2 + total) / (total * 2));
}

/** Formats basis points as "12.34 %". */
export function formatBasisPoints(bp: number): string {
  const whole = Math.floor(bp / 100);
  const fraction = String(bp % 100).padStart(2, '0');
  return `${whole}.${fraction} %`;
}
