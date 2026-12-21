/** French texts of the stock screens and server errors. */
import { isNetworkError } from '@/lib/errors';
import { serverSentence } from '@/lib/offline/text';
import type { StockMovementType } from '@/types/models';

export const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  initial: 'Stock initial',
  entry: 'Entrée de stock',
  exit: 'Sortie de stock',
  correction: 'Correction',
  sale: 'Vente',
  sale_cancel: 'Annulation de vente',
};

export const STOCK_MESSAGES = {
  estimatedValue:
    'Valeur estimée au prix d’achat des quantités en stock. Ce n’est ni un chiffre d’affaires ni un bénéfice.',
  notInstalled:
    'Le suivi du stock n’est pas encore installé sur le serveur : appliquez la migration 20261221120000_stock_management.sql dans Supabase.',
  network: 'Connexion au serveur impossible. Vérifiez votre connexion Internet et réessayez.',
  session: 'Votre session a expiré. Reconnectez-vous puis réessayez.',
  productGone: 'Ce produit n’existe plus sur le serveur.',
  unknown: 'Une erreur inattendue est survenue. Réessayez.',
} as const;

/** Tables or functions missing: the Phase 14 migration was not applied. */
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
