import { isNetworkError } from '@/lib/errors';
import { ReportFormatError } from '@/lib/stats/report';
import { serverSentence } from '@/lib/offline/text';

export const CLOSING_MESSAGES = {
  network: 'Connexion impossible. Vérifiez votre connexion puis réessayez.',
  session: 'Votre session a expiré. Reconnectez-vous pour continuer.',
  format: 'Les données de clôture reçues sont incomplètes. Réessayez dans un instant.',
  load: 'La clôture n’a pas pu être chargée. Réessayez.',
  close: 'La journée n’a pas pu être clôturée. Réessayez.',
  loadName: 'Le nom du café n’a pas pu être chargé. Réessayez plus tard.',
  saveName: 'Le nom du café n’a pas pu être enregistré. Réessayez.',
  alreadyClosed: 'Cette journée est déjà clôturée. La clôture enregistrée est affichée.',
  changed:
    'Les ventes de cette journée ont changé depuis votre vérification. Le résumé a été mis à jour : relisez-le avant de clôturer.',
  closed: 'Journée clôturée. Le rapport est enregistré et ne pourra plus être modifié.',
  tampered:
    'Attention : cette clôture a été modifiée en dehors de l’application. Ses chiffres ne correspondent plus à ceux enregistrés lors de la clôture.',
  pdf: 'Le rapport PDF n’a pas pu être créé. Réessayez.',
  shareUnavailable: 'Le partage de fichiers n’est pas disponible sur cet appareil.',
} as const;

export type ClosingErrorKind = 'alreadyClosed' | 'changed' | 'other';

type PgErrorShape = { code?: unknown; message?: unknown };

export function closingErrorKind(error: unknown): ClosingErrorKind {
  if (!error || typeof error !== 'object') return 'other';
  const { code } = error as PgErrorShape;
  if (code === '23505') return 'alreadyClosed';
  if (code === 'CM001') return 'changed';
  return 'other';
}

export function closingErrorMessage(error: unknown, action: 'load' | 'close' | 'loadName' | 'saveName'): string {
  if (isNetworkError(error)) return CLOSING_MESSAGES.network;
  if (error instanceof ReportFormatError) return CLOSING_MESSAGES.format;
  const kind = closingErrorKind(error);
  if (kind === 'alreadyClosed') return CLOSING_MESSAGES.alreadyClosed;
  if (kind === 'changed') return CLOSING_MESSAGES.changed;
  if (!error || typeof error !== 'object') return CLOSING_MESSAGES[action];
  const { code, message } = error as PgErrorShape;
  if (code === '28000' || code === '42501' || code === 'PGRST301' || code === 'PGRST303')
    return CLOSING_MESSAGES.session;
  if ((code === '22023' || code === 'P0001') && typeof message === 'string' && message)
    return serverSentence(message);
  return CLOSING_MESSAGES[action];
}
