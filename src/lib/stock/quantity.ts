/**
 * Stock quantities: integers in thousandths of the unit, like money in
 * millimes. Parsing works on the typed text, never on floating-point numbers.
 */
import type { Millimes } from '@/lib/money';
import type { Milli, StockUnit } from '@/types/models';

export const MILLI = 1000;
/** 999 999 units: far above any café stock, catches typing mistakes. */
export const QUANTITY_MAX_MILLI: Milli = 999_999 * MILLI;

type UnitInfo = { label: string; one: string; many: string; whole: boolean };

export const UNITS: Record<StockUnit, UnitInfo> = {
  piece: { label: 'Pièce', one: 'pièce', many: 'pièces', whole: true },
  bottle: { label: 'Bouteille', one: 'bouteille', many: 'bouteilles', whole: true },
  packet: { label: 'Paquet', one: 'paquet', many: 'paquets', whole: true },
  box: { label: 'Carton', one: 'carton', many: 'cartons', whole: true },
  kg: { label: 'Kilogramme (kg)', one: 'kg', many: 'kg', whole: false },
  g: { label: 'Gramme (g)', one: 'g', many: 'g', whole: false },
  l: { label: 'Litre (L)', one: 'L', many: 'L', whole: false },
  ml: { label: 'Millilitre (mL)', one: 'mL', many: 'mL', whole: false },
};

export const UNIT_KEYS = Object.keys(UNITS) as StockUnit[];

export function isStockUnit(value: unknown): value is StockUnit {
  return typeof value === 'string' && Object.hasOwn(UNITS, value);
}

/** "12", "0,25", "1.5" → thousandths; null when invalid, too precise, or not whole for a whole unit. */
export function parseQuantityToMilli(input: string, unit: StockUnit): Milli | null {
  const match = /^(\d{1,6})(?:[.,](\d{0,3}))?$/.exec(input.replace(/\s/g, ''));
  if (!match) return null;
  const milli = Number(match[1]) * MILLI + Number((match[2] ?? '').padEnd(3, '0'));
  return UNITS[unit].whole && milli % MILLI !== 0 ? null : milli;
}

/** 1500 → "1,5"; 12000 → "12". */
export function formatMilli(milli: Milli): string {
  const abs = Math.abs(milli);
  const whole = String(Math.floor(abs / MILLI)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const rest = String(abs % MILLI).padStart(3, '0').replace(/0+$/, '');
  return `${milli < 0 ? '−' : ''}${whole}${rest ? `,${rest}` : ''}`;
}

/** "3 pièces", "0,25 kg". */
export function formatQuantity(milli: Milli, unit: StockUnit): string {
  return `${formatMilli(milli)} ${Math.abs(milli) >= 2 * MILLI ? UNITS[unit].many : UNITS[unit].one}`;
}

/** "+3 pièces", "−0,25 kg", "0 pièce". */
export function formatChange(milli: Milli, unit: StockUnit): string {
  return `${milli > 0 ? '+' : ''}${formatQuantity(milli, unit)}`;
}

/** Quantity × price of one unit, in millimes rounded half up (exact: BigInt, the product may exceed 2^53). */
export function stockValue(milli: Milli, unitPriceMillimes: Millimes): Millimes {
  return Number((BigInt(milli) * BigInt(unitPriceMillimes) * 2n + 1000n) / 2000n);
}
