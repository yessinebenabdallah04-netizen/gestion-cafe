import {
  activeFilterCount,
  activeFilters,
  customDateFilter,
  dateFilterLabel,
  dateRange,
  DEFAULT_FILTERS,
  emptyResultMessage,
  isDefaultFilters,
  paramsFromKey,
  paramsKey,
  parseHistorySummary,
  parseSaleNumber,
  removeFilter,
  toParams,
  type HistoryFilters,
} from './filters';
import { ALL_SALES_KEY } from './useSales';
import { validateRange } from '@/lib/stats/periods';
import { toBusinessDate } from '@/lib/dates';

// Nothing here talks to Supabase; without this, useSales would open the native session storage.
jest.mock('@/lib/supabase', () => ({ requireSupabase: () => ({}) }));

// Friday 11 December 2026 (Tunis).
const TODAY = '2026-12-11';
const express = { id: 'p1', name: 'Express', active: true };
const sirop = { id: 'p3', name: 'Sirop menthe', active: false };

describe('date filters', () => {
  it('maps every preset to an inclusive Tunis business-date range', () => {
    expect(dateRange({ kind: 'all' }, TODAY)).toBeNull();
    expect(dateRange({ kind: 'today' }, TODAY)).toEqual({ from: '2026-12-11', to: '2026-12-11' });
    expect(dateRange({ kind: 'yesterday' }, TODAY)).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    // Week starts on Monday, never goes past today.
    expect(dateRange({ kind: 'week' }, TODAY)).toEqual({ from: '2026-12-07', to: '2026-12-11' });
    expect(dateRange({ kind: 'month' }, TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-11' });
    expect(dateRange({ kind: 'custom', from: '2026-11-28', to: '2026-12-02' }, TODAY)).toEqual({
      from: '2026-11-28',
      to: '2026-12-02',
    });
  });

  it('handles month, year and week boundaries', () => {
    expect(dateRange({ kind: 'yesterday' }, '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(dateRange({ kind: 'month' }, '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-01' });
    // Sunday: the week started on Monday 7 Dec.
    expect(dateRange({ kind: 'week' }, '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    // Monday: the week is that day only so far.
    expect(dateRange({ kind: 'week' }, '2026-12-14')).toEqual({ from: '2026-12-14', to: '2026-12-14' });
    expect(dateRange({ kind: 'month' }, '2028-02-29')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('uses the Tunis date, not UTC, for today', () => {
    // 23:30 UTC on 10 Dec is 00:30 on 11 Dec in Tunis (UTC+1).
    expect(toBusinessDate(new Date('2026-12-10T23:30:00Z'))).toBe('2026-12-11');
    expect(toBusinessDate(new Date('2026-12-10T22:59:59Z'))).toBe('2026-12-10');
  });

  it('labels the date filters in French', () => {
    expect(dateFilterLabel({ kind: 'today' })).toBe('Aujourd’hui');
    expect(dateFilterLabel({ kind: 'month' })).toBe('Ce mois');
    expect(dateFilterLabel({ kind: 'custom', from: '2026-12-01', to: '2026-12-05' })).toBe('Du 01/12/2026 au 05/12/2026');
    expect(dateFilterLabel({ kind: 'custom', from: '2026-12-05', to: '2026-12-05' })).toBe('Le 05/12/2026');
  });
});

describe('custom period validation', () => {
  it('accepts a valid range, end date included', () => {
    const r = validateRange('01/12/2026', '11/12/2026', TODAY);
    expect(r.ok && [r.period.from, r.period.to]).toEqual(['2026-12-01', '2026-12-11']);
    const one = validateRange('05/12/2026', '05/12/2026', TODAY);
    expect(one.ok).toBe(true);
  });

  it('refuses a start after the end, a future date and invalid dates', () => {
    expect(validateRange('12/12/2026', '11/12/2026', TODAY)).toEqual({
      ok: false,
      error: 'La date de début doit précéder la date de fin.',
    });
    expect(validateRange('01/12/2026', '12/12/2026', TODAY)).toEqual({
      ok: false,
      error: 'La date de fin ne peut pas être dans le futur.',
    });
    expect(validateRange('31/02/2026', '11/12/2026', TODAY).ok).toBe(false);
    expect(validateRange('', '11/12/2026', TODAY).ok).toBe(false);
  });

  it('customDateFilter refuses an inverted range', () => {
    expect(() => customDateFilter('2026-12-11', '2026-12-10')).toThrow();
    expect(customDateFilter('2026-12-10', '2026-12-11')).toEqual({ kind: 'custom', from: '2026-12-10', to: '2026-12-11' });
  });
});

describe('sale number search', () => {
  it('treats empty input as no search', () => {
    expect(parseSaleNumber('')).toEqual({ ok: true, value: null });
    expect(parseSaleNumber('   ')).toEqual({ ok: true, value: null });
  });

  it('accepts plain and prefixed numbers', () => {
    expect(parseSaleNumber('12')).toEqual({ ok: true, value: 12 });
    expect(parseSaleNumber(' n°12 ')).toEqual({ ok: true, value: 12 });
    expect(parseSaleNumber('#7')).toEqual({ ok: true, value: 7 });
    expect(parseSaleNumber('007')).toEqual({ ok: true, value: 7 });
  });

  it('refuses text, zero, negatives and huge numbers without a request', () => {
    for (const bad of ['abc', '1.5', '-3', '12a']) {
      expect(parseSaleNumber(bad)).toEqual({ ok: false, error: 'Saisissez un numéro de vente (chiffres uniquement).' });
    }
    expect(parseSaleNumber('0').ok).toBe(false);
    expect(parseSaleNumber('99999999999').ok).toBe(false);
  });
});

describe('filter parameters', () => {
  it('sends nothing for the default filters (the full history)', () => {
    const params = toParams(DEFAULT_FILTERS, TODAY);
    expect(params).toEqual({ p_from: null, p_to: null, p_status: null, p_sale_number: null, p_product_id: null });
    expect(paramsKey(params)).toBe(ALL_SALES_KEY);
  });

  it('combines every filter', () => {
    const filters: HistoryFilters = { date: { kind: 'week' }, status: 'cancelled', saleNumber: 4, product: express };
    const params = toParams(filters, TODAY);
    expect(params).toEqual({
      p_from: '2026-12-07',
      p_to: '2026-12-11',
      p_status: 'cancelled',
      p_sale_number: 4,
      p_product_id: 'p1',
    });
    expect(paramsFromKey(paramsKey(params))).toEqual(params);
  });

  it('round-trips every key', () => {
    const variants: HistoryFilters[] = [
      DEFAULT_FILTERS,
      { ...DEFAULT_FILTERS, status: 'validated' },
      { ...DEFAULT_FILTERS, saleNumber: 123 },
      { ...DEFAULT_FILTERS, product: sirop },
      { ...DEFAULT_FILTERS, date: { kind: 'custom', from: '2026-01-01', to: '2026-02-01' } },
    ];
    for (const f of variants) {
      const p = toParams(f, TODAY);
      expect(paramsFromKey(paramsKey(p))).toEqual(p);
    }
  });
});

describe('active filters and reset', () => {
  const all: HistoryFilters = { date: { kind: 'yesterday' }, status: 'validated', saleNumber: 12, product: sirop };

  it('lists one removable label per active filter', () => {
    expect(activeFilters(DEFAULT_FILTERS, TODAY)).toEqual([]);
    expect(activeFilters(all, TODAY)).toEqual([
      { key: 'date', label: 'Hier (10/12/2026)' },
      { key: 'status', label: 'Ventes terminées' },
      { key: 'saleNumber', label: 'Vente n° 12' },
      { key: 'product', label: 'Produit : Sirop menthe (désactivé)' },
    ]);
    expect(activeFilters({ ...DEFAULT_FILTERS, date: { kind: 'month' } }, TODAY)[0].label).toBe(
      'Ce mois (01/12/2026 – 11/12/2026)',
    );
    expect(activeFilterCount(all)).toBe(4);
  });

  it('removes filters one by one back to the full history', () => {
    let f = all;
    for (const key of ['date', 'status', 'saleNumber', 'product'] as const) {
      expect(isDefaultFilters(f)).toBe(false);
      f = removeFilter(f, key);
    }
    expect(f).toEqual(DEFAULT_FILTERS);
    expect(isDefaultFilters(f)).toBe(true);
    expect(activeFilterCount(f)).toBe(0);
  });

  it('explains empty results', () => {
    expect(emptyResultMessage(DEFAULT_FILTERS).title).toBe('Aucune vente enregistrée');
    expect(emptyResultMessage({ ...DEFAULT_FILTERS, saleNumber: 99 }).title).toBe('Aucune vente n° 99');
    expect(emptyResultMessage(all).title).toBe('Aucune vente ne correspond');
  });
});

describe('summary', () => {
  it('parses integer millimes, also sent as strings', () => {
    expect(
      parseHistorySummary({ completed: 4, cancelled: 1, revenue: '19250', items: 10, average: 4813, product: null }),
    ).toEqual({ completed: 4, cancelled: 1, revenue: 19250, items: 10, average: 4813, product: null });
  });

  it('reads the product part when filtering by product', () => {
    expect(
      parseHistorySummary({
        completed: 2,
        cancelled: 0,
        revenue: 10250,
        items: 5,
        average: 5125,
        product: { quantity: 4, revenue: 8000 },
      }).product,
    ).toEqual({ quantity: 4, revenue: 8000 });
  });

  it('keeps a zero summary for zero results', () => {
    expect(parseHistorySummary({ completed: 0, cancelled: 0, revenue: 0, items: 0, average: 0, product: null })).toEqual({
      completed: 0,
      cancelled: 0,
      revenue: 0,
      items: 0,
      average: 0,
      product: null,
    });
  });

  it('refuses decimals, negatives and missing fields (money stays in whole millimes)', () => {
    const base = { completed: 1, cancelled: 0, revenue: 1500, items: 1, average: 1500, product: null };
    expect(() => parseHistorySummary({ ...base, revenue: 1.5 })).toThrow();
    expect(() => parseHistorySummary({ ...base, average: -1 })).toThrow();
    expect(() => parseHistorySummary({ ...base, items: undefined })).toThrow();
    expect(() => parseHistorySummary(null)).toThrow();
    expect(() => parseHistorySummary([])).toThrow();
    expect(() => parseHistorySummary({ ...base, product: { quantity: 'x', revenue: 1 } })).toThrow();
  });
});
