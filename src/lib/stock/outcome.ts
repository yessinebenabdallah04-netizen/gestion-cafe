import type { MovementResult } from '@/lib/offline/OfflineProvider';

import type { ManualMovementType } from './validation';

const SAVED: Record<ManualMovementType, string> = {
  entry: 'Achat enregistré',
  exit: 'Sortie enregistrée',
  loss: 'Perte enregistrée',
  correction: 'Correction enregistrée',
};

export type OutcomeMessage = { tone: 'success' | 'info' | 'danger'; text: string };

/** What to tell the owner after a movement was saved on the device. */
export function outcomeMessage(result: Extract<MovementResult, { ok: true }>, type: ManualMovementType): OutcomeMessage {
  if (result.state === 'synced') return { tone: 'success', text: `${SAVED[type]}.` };
  if (result.state === 'rejected') return { tone: 'danger', text: result.movement.lastErrorMessage ?? 'Mouvement refusé par le serveur.' };
  return { tone: 'info', text: `${SAVED[type]} sur cet appareil — En attente de synchronisation.` };
}
