import { useOffline } from '@/lib/offline/OfflineProvider';

/**
 * Why a change decided on the server (settings, cost, cancelled purchase) is not
 * possible now for a product, or null. It starts from the server's latest
 * quantity: a connection is needed, and this product's operations must be sent.
 */
export function useStockBlocked(productId: string, what: string): string | null {
  const offline = useOffline();
  if (!offline.online) return `Hors ligne : ${what} demande une connexion.`;
  const waiting =
    offline.localMovements.some((m) => m.productId === productId && (m.status === 'pending' || m.status === 'syncing')) ||
    offline.localSales.some(
      (s) => (s.status === 'pending' || s.status === 'syncing') && s.items.some((i) => i.productId === productId),
    );
  return waiting ? `Des opérations de ce produit attendent leur synchronisation. Ensuite, ${what} sera possible.` : null;
}
