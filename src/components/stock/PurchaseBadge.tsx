import { Badge } from '@/components/ui';
import { PURCHASE_STATUS_LABELS, type PurchaseStatus } from '@/lib/stock/reports';

const LOOK = {
  in_stock: { icon: 'checkmark-circle', tone: 'good' },
  partly_used: { icon: 'pie-chart-outline', tone: 'good' },
  used: { icon: 'checkmark-done', tone: 'neutral' },
  partly_cancelled: { icon: 'remove-circle-outline', tone: 'danger' },
  cancelled: { icon: 'close-circle', tone: 'danger' },
  archived: { icon: 'archive-outline', tone: 'neutral' },
} as const;

export function PurchaseBadge({ status }: { status: PurchaseStatus }) {
  return <Badge label={PURCHASE_STATUS_LABELS[status]} {...LOOK[status]} />;
}
