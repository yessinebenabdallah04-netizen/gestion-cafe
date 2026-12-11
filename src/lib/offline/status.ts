/**
 * The synchronisation state shown to the owner, derived from the local queue.
 * Pure, so every case is unit-tested.
 */
import { ERROR_AFTER_ATTEMPTS, type SyncFailure } from './classify';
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

export function syncState(input: {
  online: boolean;
  syncing: boolean;
  summary: QueueSummary;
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

/** Clock warning when the device is more than 5 minutes away from the server. */
export function clockWarning(offsetMs: number | null): string | null {
  if (offsetMs === null || Math.abs(offsetMs) < 5 * 60_000) return null;
  const minutes = Math.round(Math.abs(offsetMs) / 60_000);
  return `L’heure de cet appareil a ${minutes} min ${offsetMs > 0 ? 'de retard' : 'd’avance'} sur le serveur. Corrigez-la dans les réglages : la date d’une vente faite hors ligne vient de l’horloge de l’appareil.`;
}
