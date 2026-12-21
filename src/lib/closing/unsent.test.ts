/** Warning before a closing that would leave out sales still on this device. */
import type { LocalSale } from '@/lib/offline/store';

import { unsentSales, unsentSalesWarning } from './unsent';

const sale = (status: LocalSale['status'], businessDate = '2026-12-21') => ({ status, businessDate });

it('counts the sales of that day that are not on the server', () => {
  const sales = [sale('pending'), sale('syncing'), sale('rejected'), sale('synced'), sale('pending', '2026-12-20')];
  expect(unsentSales(sales, '2026-12-21')).toEqual({ waiting: 2, refused: 1 });
  expect(sales).toHaveLength(5); // read only
});

it('says nothing when every sale of the day is on the server', () => {
  expect(unsentSalesWarning(unsentSales([sale('synced'), sale('rejected', '2026-12-20')], '2026-12-21'))).toBeNull();
});

it('explains in French what the closing would leave out', () => {
  expect(unsentSalesWarning({ waiting: 1, refused: 0 })).toBe(
    'Attention, journée incomplète : 1 vente attend encore sa synchronisation. Elle n’est pas comptée ici et ne pourra plus être ajoutée après la clôture. Traitez-la avant de clôturer.',
  );
  expect(unsentSalesWarning({ waiting: 0, refused: 1 })).toContain('1 vente refusée par le serveur demande votre action');
  expect(unsentSalesWarning({ waiting: 2, refused: 3 })).toBe(
    'Attention, journée incomplète : 2 ventes attendent encore leur synchronisation et 3 ventes refusées par le serveur demandent votre action. Elles ne sont pas comptées ici et ne pourront plus être ajoutées après la clôture. Traitez-les avant de clôturer.',
  );
});
