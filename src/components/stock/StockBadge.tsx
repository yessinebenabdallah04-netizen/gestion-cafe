import { Badge } from '@/components/ui';
import { STATUS_LABELS, stockStatus, type StockItem } from '@/lib/stock/stock';

/** "Disponible", "Stock faible", "Rupture de stock". */
export function StockBadge({ item }: { item: Pick<StockItem, 'quantityMilli' | 'minMilli' | 'perSaleMilli'> }) {
  const status = stockStatus(item);
  if (status === 'out') return <Badge label={STATUS_LABELS.out} icon="alert-circle" tone="danger" />;
  if (status === 'low') return <Badge label={STATUS_LABELS.low} icon="trending-down" tone="neutral" />;
  return <Badge label={STATUS_LABELS.available} icon="checkmark-circle" tone="good" />;
}
