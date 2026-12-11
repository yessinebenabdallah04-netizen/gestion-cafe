/**
 * Supabase access for statistics: one call to stats_report per period. The
 * function runs as the signed-in owner (security invoker + Row Level Security)
 * and only counts validated sales.
 */
import { requireSupabase } from '@/lib/supabase';

import type { Period } from './periods';
import { parseStatsReport, type StatsReport } from './report';

export async function fetchStatsReport(period: Pick<Period, 'from' | 'to' | 'previous'>): Promise<StatsReport> {
  const { data, error } = await requireSupabase().rpc('stats_report', {
    p_from: period.from,
    p_to: period.to,
    p_prev_from: period.previous?.from ?? null,
    p_prev_to: period.previous?.to ?? null,
  });
  if (error) throw error;
  return parseStatsReport(data);
}
