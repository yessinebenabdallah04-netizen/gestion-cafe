import type { Sale } from '@/types/models';

import {
  chooseSaleId,
  formatSaleDay,
  formatSaleTime,
  groupSalesByDay,
  itemCountLabel,
  previousSaleRecordedMessage,
  SALE_MESSAGES,
  saleErrorMessage,
  saleRecordedMessage,
} from './messages';

function sale(partial: Partial<Sale> & Pick<Sale, 'id' | 'business_date' | 'total_millimes'>): Sale {
  return {
    owner_id: 'o',
    sale_number: 1,
    device_id: null,
    sold_at: `${partial.business_date}T10:00:00Z`,
    item_count: 1,
    status: 'validated',
    cancelled_at: null,
    cancel_reason: null,
    created_at: '',
    updated_at: '',
    ...partial,
  };
}

describe('chooseSaleId (no duplicate sales)', () => {
  const newId = () => 'fresh-id';

  it('uses a new id when there is no uncertain attempt', () => {
    expect(chooseSaleId(null, 'cart-a', newId)).toEqual({ kind: 'use', saleId: 'fresh-id' });
  });

  it('reuses the id of an uncertain attempt for the same cart (server ignores duplicates)', () => {
    expect(chooseSaleId({ saleId: 'first-id', cartKey: 'cart-a' }, 'cart-a', newId)).toEqual({
      kind: 'use',
      saleId: 'first-id',
    });
  });

  it('asks to check the previous attempt when the cart changed', () => {
    expect(chooseSaleId({ saleId: 'first-id', cartKey: 'cart-a' }, 'cart-b', newId)).toEqual({
      kind: 'checkPrevious',
      previousId: 'first-id',
    });
  });
});

describe('saleErrorMessage', () => {
  it('explains network failures, with the no-duplicate promise when recording', () => {
    expect(saleErrorMessage(new TypeError('Failed to fetch'), 'record')).toBe(SALE_MESSAGES.networkRecord);
    expect(saleErrorMessage({ message: 'TypeError: Network request failed' }, 'load')).toBe(SALE_MESSAGES.network);
  });

  it('shows the French message written by the database functions', () => {
    expect(saleErrorMessage({ code: 'P0001', message: 'La journée du 2026-12-11 est déjà clôturée' }, 'record')).toBe(
      'La journée du 2026-12-11 est déjà clôturée.',
    );
    expect(saleErrorMessage({ code: '22023', message: 'Quantité invalide (1 à 999)' }, 'record')).toBe(
      'Quantité invalide (1 à 999).',
    );
  });

  it('maps other codes', () => {
    expect(saleErrorMessage({ code: '23503', message: 'Produit inconnu' }, 'record')).toBe(SALE_MESSAGES.productGone);
    expect(saleErrorMessage({ code: 'P0002', message: 'Vente introuvable' }, 'cancel')).toBe(SALE_MESSAGES.notFound);
    expect(saleErrorMessage({ code: '23514' }, 'cancel')).toBe(SALE_MESSAGES.reasonTooLong);
    expect(saleErrorMessage({ code: '28000' }, 'record')).toBe(SALE_MESSAGES.session);
    expect(saleErrorMessage({ code: 'PGRST301' }, 'load')).toBe(SALE_MESSAGES.session);
    expect(saleErrorMessage({ code: 'XX000', message: 'internal' }, 'record')).toBe(SALE_MESSAGES.unknown);
    expect(saleErrorMessage(undefined, 'record')).toBe(SALE_MESSAGES.unknown);
  });
});

describe('messages', () => {
  it('formats success and previous-attempt messages', () => {
    expect(saleRecordedMessage({ sale_number: 12, total_millimes: 5250 })).toBe('Vente n° 12 enregistrée · 5.250 DT');
    expect(previousSaleRecordedMessage({ sale_number: 3, total_millimes: 1500 })).toContain('vente n° 3, 1.500 DT');
    expect(itemCountLabel(1)).toBe('1 article');
    expect(itemCountLabel(3)).toBe('3 articles');
  });

  it('formats the day header with only the first letter in capitals', () => {
    expect(formatSaleDay('2026-12-11')).toBe('Vendredi 11 décembre 2026');
  });

  it('shows the time in Africa/Tunis', () => {
    expect(formatSaleTime('2026-12-11T08:15:00Z')).toBe('09:15');
    expect(formatSaleTime('2026-07-01T23:30:00Z')).toBe('00:30');
  });
});

describe('groupSalesByDay', () => {
  it('groups by business day and excludes cancelled sales from revenue', () => {
    const days = groupSalesByDay([
      sale({ id: 'a', business_date: '2026-12-11', total_millimes: 3000 }),
      sale({ id: 'b', business_date: '2026-12-11', total_millimes: 2250, status: 'cancelled', cancelled_at: 'x' }),
      sale({ id: 'c', business_date: '2026-12-11', total_millimes: 1500 }),
      sale({ id: 'd', business_date: '2026-12-10', total_millimes: 700 }),
    ]);
    expect(days.map((d) => [d.date, d.revenueMillimes, d.validatedCount, d.cancelledCount, d.sales.length])).toEqual([
      ['2026-12-11', 4500, 2, 1, 3],
      ['2026-12-10', 700, 1, 0, 1],
    ]);
  });

  it('returns no days for no sales', () => {
    expect(groupSalesByDay([])).toEqual([]);
  });
});
