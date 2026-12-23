/** The stock table: quantities known on this device, completed by the server's report (value, cost, last movement). */
import type { Millimes } from '@/lib/money';
import type { Milli, StockMovementType } from '@/types/models';

import type { StockReportRow } from './reports';
import { stockStatus, type StockItem, type StockStatus } from './stock';

export type StockLine = {
  productId: string;
  name: string;
  category: string | null;
  active: boolean;
  /** Null when the product is not tracked (or no longer). */
  item: StockItem | null;
  status: StockStatus | 'untracked';
  /** Null until the server's report is loaded. */
  value: Millimes | null;
  unknownMilli: Milli;
  last: { type: StockMovementType; at: string } | null;
  anomaly: boolean;
};

export type StockView = 'all' | 'alerts' | 'unknown' | 'untracked' | 'anomalies';

const RANK: Record<StockLine['status'], number> = { out: 0, low: 1, available: 2, untracked: 3 };

type CatalogProduct = { id: string; name: string; is_active: boolean; category_id: string };

/** Without the report, the catalog still gives the products that are not tracked. */
export function stockTable(
  items: readonly StockItem[],
  report: readonly StockReportRow[] | null,
  catalog: { products: readonly CatalogProduct[]; categories: readonly { id: string; name: string }[] },
): StockLine[] {
  const products = new Map(catalog.products.map((p) => [p.id, p]));
  const categories = new Map(catalog.categories.map((c) => [c.id, c.name]));
  const byId = new Map(items.map((i) => [i.productId, i]));
  const rows = new Map((report ?? []).map((r) => [r.productId, r]));
  const lines = [...new Set([...byId.keys(), ...rows.keys(), ...products.keys()])].map((id): StockLine => {
    const known = byId.get(id);
    const r = rows.get(id);
    const product = products.get(id);
    const item = known?.tracking ? known : null;
    return {
      productId: id,
      name: r?.name ?? known?.name ?? product?.name ?? '',
      category: r?.categoryName ?? (product ? (categories.get(product.category_id) ?? null) : null),
      active: r?.active ?? known?.active ?? product?.is_active ?? true,
      item,
      status: item ? stockStatus(item) : 'untracked',
      value: r ? r.value : null,
      unknownMilli: item && r ? r.unknownMilli : 0,
      last: r?.lastType && r.lastAt ? { type: r.lastType, at: r.lastAt } : null,
      anomaly: r ? !r.consistent : false,
    };
  });
  return lines
    .filter((l) => l.item || l.active)
    .sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name, 'fr'));
}

export function inView(line: StockLine, view: StockView): boolean {
  switch (view) {
    case 'alerts':
      return line.active && (line.status === 'out' || line.status === 'low');
    case 'unknown':
      return line.unknownMilli > 0;
    case 'untracked':
      return line.status === 'untracked';
    case 'anomalies':
      return line.anomaly;
    default:
      return true;
  }
}

/** Value of the lots whose cost is known; null until the report is loaded. */
export function knownStockValue(report: readonly StockReportRow[] | null): Millimes | null {
  return report ? report.reduce((sum, r) => sum + r.value, 0) : null;
}
