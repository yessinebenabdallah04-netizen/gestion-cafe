/**
 * Supabase access for sales. Clients never write the sales tables directly
 * (no insert/update/delete grants): a sale is recorded with the record_sale
 * function and cancelled with cancel_sale. Both run as the signed-in owner and
 * the server recomputes every total. Reads are limited to the owner's rows by
 * Row Level Security.
 */
import type { BusinessDate } from '@/lib/dates';
import { requireSupabase } from '@/lib/supabase';
import type { Sale, SaleItem } from '@/types/models';

import type { SalePayload } from './cart';
import { parseHistorySummary, type FilterParams, type HistorySummary } from './filters';

export type HistoryProduct = { id: string; name: string; active: boolean; soldNames: string[] };

const SALE_COLUMNS =
  'id, owner_id, sale_number, device_id, sold_at, business_date, total_millimes, item_count, status, cancelled_at, cancel_reason, created_at, updated_at';
const ITEM_COLUMNS =
  'id, owner_id, sale_id, product_id, product_name_snapshot, unit_price_millimes, quantity, subtotal_millimes, created_at';

export const SALES_PAGE_SIZE = 50;

export async function recordSale(payload: SalePayload): Promise<Sale> {
  const { data, error } = await requireSupabase().rpc('record_sale', { p_sale: payload });
  if (error) throw error;
  return data as Sale;
}

export async function cancelSale(saleId: string, reason: string | null): Promise<Sale> {
  const { data, error } = await requireSupabase().rpc('cancel_sale', { p_sale_id: saleId, p_reason: reason });
  if (error) throw error;
  return data as Sale;
}

/** The sale with this id, or null if the server never recorded it. */
export async function findSale(saleId: string): Promise<Sale | null> {
  const { data, error } = await requireSupabase().from('sales').select(SALE_COLUMNS).eq('id', saleId).maybeSingle();
  if (error) throw error;
  return (data as Sale | null) ?? null;
}

/** Newest first, one page at a time. */
export async function fetchSales(offset = 0, limit = SALES_PAGE_SIZE): Promise<Sale[]> {
  const { data, error } = await requireSupabase()
    .from('sales')
    .select(SALE_COLUMNS)
    .order('sold_at', { ascending: false })
    .order('sale_number', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return data as Sale[];
}

export async function fetchSaleItems(saleId: string): Promise<SaleItem[]> {
  const { data, error } = await requireSupabase()
    .from('sale_items')
    .select(ITEM_COLUMNS)
    .eq('sale_id', saleId)
    .order('product_name_snapshot');
  if (error) throw error;
  return data as SaleItem[];
}

// ---- history filters (Phase 9) ------------------------------------------------

/**
 * One page of the sales matching the filters, newest first. The filtering is
 * done by the filtered_sales function (security invoker: Row Level Security
 * applies), so only one page travels, never the whole history.
 */
export async function fetchFilteredSales(
  params: FilterParams,
  offset = 0,
  limit = SALES_PAGE_SIZE,
): Promise<Sale[]> {
  const { data, error } = await requireSupabase()
    .rpc('filtered_sales', params)
    .select(SALE_COLUMNS)
    .order('sold_at', { ascending: false })
    .order('sale_number', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return data as unknown as Sale[];
}

/** Totals of every sale matching the filters (not only the loaded page), in one request. */
export async function fetchHistorySummary(params: FilterParams): Promise<HistorySummary> {
  const { data, error } = await requireSupabase().rpc('sales_history_summary', params);
  if (error) throw error;
  return parseHistorySummary(data);
}

/** Products that appear in the owner's sales, active or deactivated, for the product filter. */
export async function fetchHistoryProducts(): Promise<HistoryProduct[]> {
  const { data, error } = await requireSupabase().rpc('history_products');
  if (error) throw error;
  return (data as { id: string; name: string; is_active: boolean; sold_names: string[] | null }[]).map((p) => ({
    id: p.id,
    name: p.name,
    active: p.is_active,
    soldNames: p.sold_names ?? [],
  }));
}

/** Whether the business day of a sale is closed (its sales can then no longer be cancelled). */
export async function isDayClosed(date: BusinessDate): Promise<boolean> {
  const { data, error } = await requireSupabase()
    .from('daily_closures')
    .select('id')
    .eq('business_date', date)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}
