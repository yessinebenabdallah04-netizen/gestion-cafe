/**
 * What to do when sending a sale to the server fails.
 *
 * - retry: the outcome is unknown or temporary (no network, timeout, server
 *   busy). The same sale id is sent again later; record_sale ignores a sale it
 *   already has, so a retry can never create a duplicate.
 * - auth: the session expired or is missing. Nothing is sent until the owner
 *   signs in again; the sale stays pending.
 * - rejected: the server checked the sale and refused it (closed day, date in
 *   the future, unknown product, invalid data). Sending it again cannot change
 *   the answer, so it is kept as it is and needs the owner's attention. Only a
 *   sale refused for lack of stock can be sent again, by the owner, once the
 *   stock was corrected (store.requeueSale).
 */
import { isNetworkError } from '@/lib/errors';

import { frenchDates, serverSentence } from './text';

export type FailureKind = 'retry' | 'auth' | 'rejected';

export type SyncFailure = { kind: FailureKind; code: string; message: string };

export class SyncTimeoutError extends Error {
  constructor() {
    super('Délai dépassé');
    this.name = 'SyncTimeoutError';
  }
}

const AUTH_CODES = new Set(['28000', '42501', 'PGRST301', 'PGRST302', 'PGRST303']);
/** Raised by record_sale or the database after checking the sale. */
const REJECT_CODES = new Set(['P0001', '22023', '23503', '23505', '23514', '22P02', '22007', '22008']);

/** Hint of the server's stock refusals (Phase 14), kept as the local error code. */
export const STOCK_INSUFFICIENT = 'stock_insufficient';

type ErrorShape = { code?: unknown; message?: unknown; status?: unknown; hint?: unknown };

export function classifyFailure(error: unknown, subject: 'sale' | 'movement' = 'sale'): SyncFailure {
  if (error instanceof SyncTimeoutError) {
    return { kind: 'retry', code: 'timeout', message: 'Le serveur n’a pas répondu à temps. Nouvel essai automatique.' };
  }
  if (isNetworkError(error)) {
    return { kind: 'retry', code: 'network', message: 'Pas de connexion au serveur. Nouvel essai automatique.' };
  }
  const { code, message, status, hint } = (error && typeof error === 'object' ? error : {}) as ErrorShape;
  const text = typeof message === 'string' && message ? message : '';
  if ((typeof code === 'string' && AUTH_CODES.has(code)) || status === 401) {
    return {
      kind: 'auth',
      code: typeof code === 'string' ? code : '401',
      message: 'Session expirée : reconnectez-vous pour synchroniser.',
    };
  }
  if (typeof code === 'string' && REJECT_CODES.has(code)) {
    if (code === 'P0001' && typeof hint === 'string' && hint.startsWith('stock_')) {
      return { kind: 'rejected', code: hint, message: stockRejection(hint, text, subject) };
    }
    return { kind: 'rejected', code, message: subject === 'sale' ? rejectionMessage(code, text) : movementRejection(code, text) };
  }
  return {
    kind: 'retry',
    code: typeof code === 'string' && code ? code : 'unknown',
    // The raw server text may be technical (English, SQL): never shown, the code is kept for diagnosis.
    message: 'Erreur inattendue du serveur. Nouvel essai automatique.',
  };
}

function stockRejection(hint: string, serverText: string, subject: 'sale' | 'movement'): string {
  if (subject === 'sale') {
    return `${serverSentence(serverText)} La vente reste sur cet appareil et n’est pas comptée : corrigez le stock, puis renvoyez-la.`;
  }
  const next =
    hint === 'stock_conflict'
      ? 'La correction n’a pas été appliquée, pour ne pas effacer ce changement : recomptez, puis refaites la correction.'
      : 'Le mouvement n’a pas été appliqué.';
  return `${serverSentence(serverText)} ${next}`;
}

function movementRejection(code: string, rawText: string): string {
  if (code === '23503') return 'Ce produit n’existe plus sur le serveur. Le mouvement n’a pas été appliqué.';
  const reason = (code === 'P0001' || code === '22023') && rawText ? serverSentence(rawText) : 'Données invalides.';
  return `Refusé par le serveur : ${reason} Le mouvement n’a pas été appliqué.`;
}

function rejectionMessage(code: string, rawText: string): string {
  // Only CaféManager's own server messages (P0001, 22023, written in French) are shown;
  // PostgreSQL's technical texts (constraints, formats) are replaced by a plain sentence.
  const serverText = code === 'P0001' || code === '22023' ? frenchDates(rawText) : '';
  const reason = serverText ? (serverText.endsWith('.') ? serverText : `${serverText}.`) : '';
  if (code === 'P0001' && /clôtur/i.test(serverText)) {
    return `${reason} Une journée clôturée ne peut plus recevoir de vente : cette vente reste sur cet appareil et n’est pas comptée.`;
  }
  if (code === '23503') {
    return 'Un produit de cette vente n’existe plus sur le serveur. La vente reste sur cet appareil et n’est pas comptée.';
  }
  if (code === '23505') {
    return 'Identifiant de vente déjà utilisé par un autre compte. La vente reste sur cet appareil et n’est pas comptée.';
  }
  return `Refusée par le serveur : ${reason || 'données invalides.'} La vente reste sur cet appareil et n’est pas comptée.`;
}

/** Waiting time before the next automatic attempt: 10 s, 30 s, 1 min, 2 min, 5 min, 10 min, then every 30 min. */
export const RETRY_DELAYS_MS = [10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000] as const;

export function retryDelayMs(attempts: number): number {
  const index = Math.max(0, Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1));
  return RETRY_DELAYS_MS[index];
}

/** After this many failed attempts a sale is shown as "Erreur de synchronisation" (it is still retried). */
export const ERROR_AFTER_ATTEMPTS = 5;
