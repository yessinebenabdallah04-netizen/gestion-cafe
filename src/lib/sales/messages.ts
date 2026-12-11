/**
 * French messages for sales errors, the retry rule that prevents duplicate
 * sales, and history helpers. Pure functions, easy to test.
 */
import { isNetworkError } from '@/lib/errors';
import { formatMillimes, sumMillimes, type Millimes } from '@/lib/money';
import { BUSINESS_TIMEZONE, formatBusinessDateFr, type BusinessDate } from '@/lib/dates';
import type { Sale } from '@/types/models';

export const SALE_MESSAGES = {
  networkRecord:
    'Connexion impossible : la vente n’a pas pu être confirmée. Réessayez — elle ne sera jamais enregistrée deux fois.',
  network: 'Connexion au serveur impossible. Vérifiez votre connexion Internet et réessayez.',
  session: 'Votre session a expiré. Reconnectez-vous puis réessayez.',
  productGone: 'Un produit de la vente n’existe plus. Retirez-le de la vente puis réessayez.',
  notFound: 'Vente introuvable. Actualisez l’historique.',
  reasonTooLong: 'Le motif ne doit pas dépasser 200 caractères.',
  unknown: 'Une erreur inattendue est survenue. Réessayez.',
} as const;

export const CANCEL_REASON_MAX = 200;

type PgErrorShape = { code?: unknown; message?: unknown };

/** Codes raised by record_sale / cancel_sale with a French message meant for the owner. */
const SERVER_MESSAGE_CODES = new Set(['P0001', '22023']);

export function saleErrorMessage(error: unknown, action: 'record' | 'cancel' | 'load'): string {
  if (isNetworkError(error)) return action === 'record' ? SALE_MESSAGES.networkRecord : SALE_MESSAGES.network;
  if (!error || typeof error !== 'object') return SALE_MESSAGES.unknown;
  const { code, message } = error as PgErrorShape;
  if (typeof code === 'string' && SERVER_MESSAGE_CODES.has(code) && typeof message === 'string' && message) {
    return message.endsWith('.') ? message : `${message}.`;
  }
  if (code === '23503') return SALE_MESSAGES.productGone;
  if (code === 'P0002' || code === 'PGRST116') return SALE_MESSAGES.notFound;
  if (code === '23514' && action === 'cancel') return SALE_MESSAGES.reasonTooLong;
  if (code === '28000' || code === '42501' || code === 'PGRST301' || code === 'PGRST303') return SALE_MESSAGES.session;
  return SALE_MESSAGES.unknown;
}

/**
 * A recording attempt whose outcome is unknown: the request failed on the
 * network, so the server may or may not have recorded the sale.
 */
export type UncertainAttempt = { saleId: string; cartKey: string };

export type SaleIdDecision =
  /** Use this id (a retry of the same cart reuses the uncertain id: the server ignores duplicates). */
  | { kind: 'use'; saleId: string }
  /** The cart changed after an uncertain attempt: first check whether that attempt was recorded. */
  | { kind: 'checkPrevious'; previousId: string };

export function chooseSaleId(uncertain: UncertainAttempt | null, cartKey: string, newId: () => string): SaleIdDecision {
  if (!uncertain) return { kind: 'use', saleId: newId() };
  if (uncertain.cartKey === cartKey) return { kind: 'use', saleId: uncertain.saleId };
  return { kind: 'checkPrevious', previousId: uncertain.saleId };
}

export function previousSaleRecordedMessage(sale: Pick<Sale, 'sale_number' | 'total_millimes'>): string {
  return `La tentative précédente avait bien été enregistrée (vente n° ${sale.sale_number}, ${formatMillimes(sale.total_millimes)}). Votre vente modifiée n’a pas encore été enregistrée : vérifiez l’historique, puis validez à nouveau si nécessaire.`;
}

export function saleRecordedMessage(sale: Pick<Sale, 'sale_number' | 'total_millimes'>): string {
  return `Vente n° ${sale.sale_number} enregistrée · ${formatMillimes(sale.total_millimes)}`;
}

// ---- history ---------------------------------------------------------------

export type SaleDay = {
  date: BusinessDate;
  sales: Sale[];
  /** Validated sales only: cancelled sales never count toward revenue. */
  revenueMillimes: Millimes;
  validatedCount: number;
  cancelledCount: number;
};

/** Groups sales (already sorted newest first) by business day. */
export function groupSalesByDay(sales: readonly Sale[]): SaleDay[] {
  const days: SaleDay[] = [];
  for (const sale of sales) {
    let day = days[days.length - 1];
    if (!day || day.date !== sale.business_date) {
      day = { date: sale.business_date, sales: [], revenueMillimes: 0, validatedCount: 0, cancelledCount: 0 };
      days.push(day);
    }
    day.sales.push(sale);
  }
  for (const day of days) {
    const validated = day.sales.filter((s) => s.status === 'validated');
    day.revenueMillimes = sumMillimes(validated.map((s) => s.total_millimes));
    day.validatedCount = validated.length;
    day.cancelledCount = day.sales.length - validated.length;
  }
  return days;
}

const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: BUSINESS_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
});

/** "14:05" in the business time zone (Africa/Tunis). */
export function formatSaleTime(isoDate: string): string {
  return timeFormatter.format(new Date(isoDate));
}

/** Day header: "Vendredi 11 décembre 2026" (French: only the first letter is a capital). */
export function formatSaleDay(date: BusinessDate): string {
  const text = formatBusinessDateFr(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function itemCountLabel(count: number): string {
  return `${count} article${count > 1 ? 's' : ''}`;
}
