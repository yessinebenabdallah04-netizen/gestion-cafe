/**
 * The synchronisation state shown to the owner, derived from the local queue.
 * Pure, so every case is unit-tested.
 */
import { ERROR_AFTER_ATTEMPTS, type SyncFailure } from './classify';
import type { LocalMovement } from './stockStore';
import type { LocalSale } from './store';

export { frenchDates } from './text';

export type SyncState =
  | 'offline'
  | 'syncing'
  | 'attention'
  | 'error'
  | 'pending'
  | 'synced';

export const SYNC_STATE_LABELS: Record<SyncState, string> = {
  offline: 'Hors ligne',
  syncing: 'Synchronisation en cours',
  attention: 'Action requise',
  error: 'Erreur de synchronisation',
  pending: 'En attente',
  synced: 'Synchronisé',
};

export type QueueSummary = {
  pending: number;
  rejected: number;
  syncedRecently: number;
  /** Highest number of failed attempts among pending sales. */
  maxAttempts: number;
};

export function summarizeQueue(sales: readonly LocalSale[]): QueueSummary {
  let pending = 0;
  let rejected = 0;
  let syncedRecently = 0;
  let maxAttempts = 0;
  for (const s of sales) {
    if (s.status === 'pending' || s.status === 'syncing') {
      pending++;
      maxAttempts = Math.max(maxAttempts, s.attempts);
    } else if (s.status === 'rejected') rejected++;
    else syncedRecently++;
  }
  return { pending, rejected, syncedRecently, maxAttempts };
}

/** Stock movements waiting or refused (Phase 14), counted apart from sales. */
export type MovementSummary = Pick<QueueSummary, 'pending' | 'rejected' | 'maxAttempts'>;

export function summarizeMovements(movements: readonly Pick<LocalMovement, 'status' | 'attempts'>[]): MovementSummary {
  const waiting = movements.filter((m) => m.status === 'pending' || m.status === 'syncing');
  return {
    pending: waiting.length,
    rejected: movements.filter((m) => m.status === 'rejected').length,
    maxAttempts: waiting.reduce((max, m) => Math.max(max, m.attempts), 0),
  };
}

/** Everything waiting on this device, for the overall state. */
export function wholeQueue(sales: QueueSummary, movements: MovementSummary): MovementSummary {
  return {
    pending: sales.pending + movements.pending,
    rejected: sales.rejected + movements.rejected,
    maxAttempts: Math.max(sales.maxAttempts, movements.maxAttempts),
  };
}

export function syncState(input: {
  online: boolean;
  syncing: boolean;
  summary: MovementSummary;
  authError: SyncFailure | null;
}): SyncState {
  const { online, syncing, summary, authError } = input;
  if (summary.rejected > 0 || (authError && summary.pending > 0)) return 'attention';
  if (!online) return 'offline';
  if (syncing) return 'syncing';
  if (summary.pending > 0) return summary.maxAttempts >= ERROR_AFTER_ATTEMPTS ? 'error' : 'pending';
  return 'synced';
}

/** "3 ventes en attente", "1 vente à vérifier"… */
export function countLabel(n: number, what: 'pending' | 'rejected' | 'synced'): string {
  const plural = n > 1 ? 's' : '';
  switch (what) {
    case 'pending':
      return `${n} vente${plural} en attente`;
    case 'rejected':
      return `${n} vente${plural} à vérifier`;
    case 'synced':
      return `${n} vente${plural} synchronisée${plural}`;
  }
}

/** "2 mouvements de stock en attente", "1 mouvement de stock à vérifier". */
export function movementCountLabel(n: number, what: 'pending' | 'rejected'): string {
  return `${n} mouvement${n > 1 ? 's' : ''} de stock ${what === 'pending' ? 'en attente' : 'à vérifier'}`;
}

/** Clock warning when the device is more than 5 minutes away from the server. */
export function clockWarning(offsetMs: number | null): string | null {
  if (offsetMs === null || Math.abs(offsetMs) < 5 * 60_000) return null;
  const minutes = Math.round(Math.abs(offsetMs) / 60_000);
  return `L’heure de cet appareil a ${minutes} min ${offsetMs > 0 ? 'de retard' : 'd’avance'} sur le serveur. Corrigez-la dans les réglages : la date d’une vente faite hors ligne vient de l’horloge de l’appareil.`;
}
