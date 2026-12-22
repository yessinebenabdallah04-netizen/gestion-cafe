/** One request per period to profit_report (owner's rows only, validated sales only). */
import { requireSupabase } from '@/lib/supabase';

import { parseProfitReport, type ProfitReport } from './report';

/** key = "2026-12-01|2026-12-31" */
export async function fetchProfitReport(key: string): Promise<ProfitReport> {
  const [from, to] = key.split('|');
  const { data, error } = await requireSupabase().rpc('profit_report', { p_from: from, p_to: to });
  if (error) throw error;
  return parseProfitReport(data);
}
