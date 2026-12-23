/** French texts of the stock screens and server errors. */
import { isNetworkError } from '@/lib/errors';
import { serverSentence } from '@/lib/offline/text';
import type { StockMovementType } from '@/types/models';

export const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  initial: 'Stock initial',
  entry: 'Achat',
  exit: 'Sortie de stock',
  loss: 'Perte',
  correction: 'Correction',
  sale: 'Vente',
  sale_cancel: 'Annulation de vente',
  purchase_cancel: 'Annulation d’achat',
};

export const STOCK_MESSAGES = {
  stockValue: 'Coût d’achat de ce qui reste en stock. Ce n’est ni un chiffre d’affaires ni un bénéfice.',
  unknownCost: 'Coût d’achat inconnu',
  notInstalled:
    'Cette fonction n’est pas encore installée sur le serveur : appliquez dans Supabase les migrations du dossier supabase/migrations qui manquent (voir README).',
  network: 'Connexion au serveur impossible. Vérifiez votre connexion Internet et réessayez.',
  session: 'Votre session a expiré. Reconnectez-vous puis réessayez.',
  productGone: 'Ce produit n’existe plus sur le serveur.',
  unknown: 'Une erreur inattendue est survenue. Réessayez.',
} as const;

/** Tables or functions missing: a stock migration (Phase 14 or 15) was not applied. */
const NOT_INSTALLED = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);

export function stockErrorMessage(error: unknown): string {
  if (isNetworkError(error)) return STOCK_MESSAGES.network;
  const { code, message } = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown };
  if (typeof code !== 'string') return STOCK_MESSAGES.unknown;
  if (NOT_INSTALLED.has(code)) return STOCK_MESSAGES.notInstalled;
  if ((code === 'P0001' || code === '22023') && typeof message === 'string' && message) return serverSentence(message);
  if (code === '23503') return STOCK_MESSAGES.productGone;
  if (code === '28000' || code === '42501' || code === 'PGRST301' || code === 'PGRST303') return STOCK_MESSAGES.session;
  return STOCK_MESSAGES.unknown;
}
