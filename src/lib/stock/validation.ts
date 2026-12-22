/** Stock forms: input checks, same limits as the database. Pure functions. */
import { PRICE_MAX_MILLIMES } from '@/lib/catalog/validation';
import { isBusinessDate, type BusinessDate } from '@/lib/dates';
import { formatMillimes, parseDinarsToMillimes, type Millimes } from '@/lib/money';
import type { Milli, StockUnit } from '@/types/models';

import { formatQuantity, parseQuantityToMilli, stockValue, UNITS } from './quantity';
import type { StockItem } from './stock';

export const REASON_MAX = 200;

/** What the owner can record by hand (works offline). */
export type ManualMovementType = 'entry' | 'exit' | 'correction';
export type MovementValues = {
  type: ManualMovementType;
  quantityMilli: Milli;
  reason: string | null;
  /** Entry only. Without it, the server records a purchase lot of unknown cost. */
  purchase?: Purchase;
};

/** What a stock entry cost: the price of one stock unit, or the exact total (better for g and mL). */
export type Purchase = {
  cost: { unitMillimes: Millimes } | { totalMillimes: Millimes } | null;
  /** Null = the day of the entry. */
  date: BusinessDate | null;
  /** Invoice or delivery note number. */
  reference: string | null;
};

export const PURCHASE_REFERENCE_MAX = 100;

/** Same limits as the server (stock_cost_input, record_stock_movement); French explanation, or null. */
export function purchaseError(purchase: Purchase, quantityMilli: Milli, today: BusinessDate): string | null {
  const { cost, date, reference } = purchase;
  if (cost) {
    const amount = 'unitMillimes' in cost ? cost.unitMillimes : cost.totalMillimes;
    const max = 'unitMillimes' in cost ? PRICE_MAX_MILLIMES : stockValue(quantityMilli, PRICE_MAX_MILLIMES);
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > max) return 'Prix d’achat invalide.';
  }
  if (date !== null && (!isBusinessDate(date) || date < '2000-01-01')) return 'Date d’achat invalide.';
  if (date !== null && date > today) return 'La date d’achat ne peut pas être dans le futur.';
  if (reference !== null && (!reference.trim() || reference.length > PURCHASE_REFERENCE_MAX)) {
    return `La référence d’achat doit contenir 1 à ${PURCHASE_REFERENCE_MAX} caractères.`;
  }
  return null;
}

export type Checked<V, K extends string> = { ok: true; values: V } | { ok: false; errors: Partial<Record<K, string>> };

function quantityError(text: string, unit: StockUnit): string {
  if (!text.trim()) return 'Saisissez une quantité.';
  return UNITS[unit].whole
    ? 'Quantité invalide : saisissez un nombre entier.'
    : 'Quantité invalide. Exemple : 2,5 (3 décimales au maximum).';
}

export function validateMovement(
  input: { type: ManualMovementType; quantity: string; reason: string },
  item: Pick<StockItem, 'unit' | 'quantityMilli'>,
): Checked<MovementValues, 'quantity' | 'reason'> {
  const errors: Partial<Record<'quantity' | 'reason', string>> = {};
  const milli = parseQuantityToMilli(input.quantity, item.unit);
  if (milli === null) errors.quantity = quantityError(input.quantity, item.unit);
  else if (milli === 0 && input.type !== 'correction') errors.quantity = 'La quantité doit être supérieure à 0.';
  else if (input.type === 'exit' && milli > item.quantityMilli) {
    errors.quantity = `Stock insuffisant (disponible : ${formatQuantity(item.quantityMilli, item.unit)}).`;
  } else if (input.type === 'correction' && milli === item.quantityMilli) {
    errors.quantity = 'Le stock affiché est déjà de cette quantité.';
  }
  const reason = input.reason.trim().replace(/\s+/g, ' ');
  if (reason.length > REASON_MAX) errors.reason = `Le motif ne doit pas dépasser ${REASON_MAX} caractères.`;
  else if (!reason && input.type !== 'entry') errors.reason = 'Indiquez le motif.';

  if (milli === null || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, values: { type: input.type, quantityMilli: milli, reason: reason || null } };
}

export type SettingsInput = { unit: StockUnit; quantity: string; min: string; perSale: string; purchasePrice: string };
export type SettingsValues = {
  unit: StockUnit;
  min_milli: Milli;
  per_sale_milli: Milli;
  purchase_price_millimes: number | null;
  /** Counted quantity: only when tracking starts, restarts, or changes unit. */
  quantity_milli: Milli | null;
};
type SettingsField = 'quantity' | 'min' | 'perSale' | 'purchasePrice';

/** Is a counted quantity needed to save these settings? (Never guessed for the owner.) */
export function needsCount(current: Pick<StockItem, 'tracking' | 'unit'> | null, unit: StockUnit): boolean {
  return !current || !current.tracking || current.unit !== unit;
}

export function validateSettings(
  input: SettingsInput,
  current: Pick<StockItem, 'tracking' | 'unit'> | null,
): Checked<SettingsValues, SettingsField> {
  const errors: Partial<Record<SettingsField, string>> = {};
  const counted = needsCount(current, input.unit);
  const quantity = counted ? parseQuantityToMilli(input.quantity, input.unit) : null;
  if (counted && quantity === null) {
    errors.quantity = input.quantity.trim() ? quantityError(input.quantity, input.unit) : 'Comptez votre stock et saisissez la quantité (0 si vous n’en avez plus).';
  }
  const min = input.min.trim() ? parseQuantityToMilli(input.min, input.unit) : 0;
  if (min === null) errors.min = quantityError(input.min, input.unit);
  const perSale = parseQuantityToMilli(input.perSale, input.unit);
  if (perSale === null) errors.perSale = quantityError(input.perSale, input.unit);
  else if (perSale === 0) errors.perSale = 'La quantité doit être supérieure à 0.';
  const price = input.purchasePrice.trim() ? parseDinarsToMillimes(input.purchasePrice) : null;
  if (input.purchasePrice.trim() && price === null) errors.purchasePrice = 'Prix invalide. Exemple : 1.500 (3 décimales au maximum).';
  else if (price !== null && price > PRICE_MAX_MILLIMES) {
    errors.purchasePrice = `Le prix ne peut pas dépasser ${formatMillimes(PRICE_MAX_MILLIMES)}.`;
  }
  if (Object.keys(errors).length > 0 || min === null || perSale === null) return { ok: false, errors };
  return {
    ok: true,
    values: {
      unit: input.unit,
      min_milli: min,
      per_sale_milli: perSale,
      purchase_price_millimes: price,
      quantity_milli: quantity,
    },
  };
}
