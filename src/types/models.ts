/** Row shapes of the Supabase tables (see supabase/migrations). Money in millimes. */
import type { Millimes } from '@/lib/money';
import type { BusinessDate } from '@/lib/dates';

export type Category = {
  id: string;
  owner_id: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type Product = {
  id: string;
  owner_id: string;
  category_id: string;
  name: string;
  price_millimes: Millimes;
  image_url: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type SaleStatus = 'validated' | 'cancelled';

export type Sale = {
  id: string;
  owner_id: string;
  sale_number: number;
  device_id: string | null;
  sold_at: string;
  business_date: BusinessDate;
  total_millimes: Millimes;
  item_count: number;
  status: SaleStatus;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type SaleItem = {
  id: string;
  owner_id: string;
  sale_id: string;
  product_id: string;
  product_name_snapshot: string;
  unit_price_millimes: Millimes;
  quantity: number;
  subtotal_millimes: Millimes;
  created_at: string;
};

export type DailyClosure = {
  id: string;
  owner_id: string;
  business_date: BusinessDate;
  total_revenue_millimes: Millimes;
  total_products_sold: number;
  total_transactions: number;
  cancelled_transactions: number;
  /** Rounded half up (Phase 8). */
  average_sale_millimes: Millimes;
  report: ProductStat[];
  /** Café name, totals, products, categories and hours at closing time (Phase 8). */
  snapshot: Record<string, unknown>;
  /** SHA-256 of every stored figure; checked by the closure_intact computed field. */
  integrity_sha256: string | null;
  closed_at: string;
};

export type ProductStat = {
  product_id: string;
  product_name: string;
  category_name: string;
  is_active: boolean;
  quantity_sold: number;
  revenue_millimes: Millimes;
  /** Share of revenue in basis points (5294 = 52.94 %). */
  share_bp: number;
};

export type DailySummary = {
  business_date: BusinessDate;
  revenue_millimes: Millimes;
  transactions: number;
  products_sold: number;
  cancelled_transactions: number;
};

/** Payload of the record_sale RPC. */
export type RecordSalePayload = {
  id: string;
  sold_at: string;
  device_id?: string;
  items: {
    id: string;
    product_id: string;
    product_name: string;
    unit_price_millimes: Millimes;
    quantity: number;
  }[];
};

// ---- stock (Phase 14) ----------------------------------------------------------

/** Quantities are integers in thousandths of the unit (1 piece = 1000, 0,250 kg = 250). */
export type Milli = number;

export type StockUnit = 'piece' | 'kg' | 'g' | 'l' | 'ml' | 'bottle' | 'packet' | 'box';

/** Stock settings and current quantity. A product without a row is not tracked. */
export type ProductStock = {
  product_id: string;
  tracking: boolean;
  unit: StockUnit;
  quantity_milli: Milli;
  min_milli: Milli;
  /** Stock used by one unit sold. */
  per_sale_milli: Milli;
  /** Purchase price of one stock unit, when known. */
  purchase_price_millimes: Millimes | null;
};

export type StockMovementType = 'initial' | 'entry' | 'exit' | 'correction' | 'sale' | 'sale_cancel';

/** One line of the stock journal (never changed or deleted). */
export type StockMovement = {
  id: string;
  seq: number;
  product_id: string;
  product_name_snapshot: string;
  type: StockMovementType;
  unit: StockUnit;
  /** Signed change: before + change = after. */
  quantity_milli: Milli;
  before_milli: Milli;
  after_milli: Milli;
  reason: string | null;
  sale_id: string | null;
  created_by: string;
  occurred_at: string;
  created_at: string;
};
