import { isNetworkError } from '@/lib/errors';

import { ReportFormatError } from './report';
import { serverSentence } from '@/lib/offline/text';

export const STATS_MESSAGES = {
  network:
    'Connexion impossible : les statistiques n’ont pas pu être chargées. Vérifiez votre connexion puis réessayez.',
  session: 'Votre session a expiré. Reconnectez-vous pour voir les statistiques.',
  format: 'Les statistiques reçues sont incomplètes. Réessayez dans un instant.',
  unknown: 'Les statistiques n’ont pas pu être chargées. Réessayez.',
  grossRevenue:
    'Chiffre d’affaires brut : total des ventes validées, sans déduire les coûts. Ce n’est pas le bénéfice.',
} as const;

type PgErrorShape = { code?: unknown; message?: unknown };

export function statsErrorMessage(error: unknown): string {
  if (isNetworkError(error)) return STATS_MESSAGES.network;
  if (error instanceof ReportFormatError) return STATS_MESSAGES.format;
  if (!error || typeof error !== 'object') return STATS_MESSAGES.unknown;
  const { code, message } = error as PgErrorShape;
  if (code === '22023' && typeof message === 'string' && message)
    return serverSentence(message);
  if (code === '28000' || code === '42501' || code === 'PGRST301' || code === 'PGRST303') return STATS_MESSAGES.session;
  return STATS_MESSAGES.unknown;
}
