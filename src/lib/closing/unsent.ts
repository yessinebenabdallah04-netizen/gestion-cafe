/** Sales of this device that a closing would leave out for good. */
import type { BusinessDate } from '@/lib/dates';
import type { LocalSale } from '@/lib/offline/store';

export type UnsentSales = { waiting: number; refused: number };

/** The day's sales still on this device: waiting to be sent, or refused by the server. */
export function unsentSales(sales: readonly Pick<LocalSale, 'status' | 'businessDate'>[], date: BusinessDate): UnsentSales {
  const ofDay = sales.filter((s) => s.businessDate === date);
  return {
    waiting: ofDay.filter((s) => s.status === 'pending' || s.status === 'syncing').length,
    refused: ofDay.filter((s) => s.status === 'rejected').length,
  };
}

/** French warning shown before closing the day, or null when every sale is on the server. */
export function unsentSalesWarning({ waiting, refused }: UnsentSales): string | null {
  const parts: string[] = [];
  if (waiting > 0) {
    parts.push(waiting === 1 ? '1 vente attend encore sa synchronisation' : `${waiting} ventes attendent encore leur synchronisation`);
  }
  if (refused > 0) {
    parts.push(
      refused === 1
        ? '1 vente refusée par le serveur demande votre action'
        : `${refused} ventes refusées par le serveur demandent votre action`,
    );
  }
  if (parts.length === 0) return null;
  const consequence =
    waiting + refused === 1
      ? 'Elle n’est pas comptée ici et ne pourra plus être ajoutée après la clôture. Traitez-la avant de clôturer.'
      : 'Elles ne sont pas comptées ici et ne pourront plus être ajoutées après la clôture. Traitez-les avant de clôturer.';
  return `Attention, journée incomplète : ${parts.join(' et ')}. ${consequence}`;
}

/** The device's own sales cannot be read: the check above is impossible. */
export const UNSENT_UNKNOWN =
  'Le stockage local de cet appareil ne fonctionne pas : impossible de vérifier si des ventes attendent encore leur synchronisation. Après la clôture, elles ne pourront plus être ajoutées.';
