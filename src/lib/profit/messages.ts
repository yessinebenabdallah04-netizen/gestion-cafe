import { stockErrorMessage } from '@/lib/stock/messages';
import { ReportFormatError } from '@/lib/stats/report';
import { STATS_MESSAGES } from '@/lib/stats/messages';

export const PROFIT_MESSAGES = {
  gross: 'Bénéfice brut = ventes dont le coût est connu − coût d’achat de ces mêmes ventes. Les charges (loyer, salaires…) et les pertes ne sont pas déduites.',
  unknown: 'Aucun coût d’achat connu sur cette période : le bénéfice ne peut pas être calculé.',
  net: 'Bénéfice net non disponible : les charges ne sont pas saisies dans CaféManager.',
} as const;

export const profitErrorMessage = (error: unknown): string =>
  error instanceof ReportFormatError ? STATS_MESSAGES.format : stockErrorMessage(error);
