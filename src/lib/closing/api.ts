/**
 * Supabase access for daily closings. The app never writes daily_closures: a
 * day is closed with the close_day function, which recomputes every figure
 * from the database and stores the snapshot. Reads are limited to the owner's
 * rows by Row Level Security.
 */
import type { BusinessDate } from '@/lib/dates';
import { fetchStatsReport } from '@/lib/stats/api';
import { requireSupabase } from '@/lib/supabase';

import {
  CLOSING_COLUMNS,
  CLOSING_LIST_COLUMNS,
  cleanCafeName,
  closingExpectation,
  parseClosing,
  parseClosingList,
  summaryFromReport,
  type Closing,
  type ClosingListItem,
  type ClosingSummary,
} from './closing';

export const CLOSINGS_PAGE_SIZE = 30;

export type ClosingDay = { cafeName: string | null } & (
  { status: 'closed'; closing: Closing } | { status: 'open'; summary: ClosingSummary }
);

export type StoredClosing = { closing: Closing | null; cafeName: string | null };

/** The closing of this day, or null when the day is still open. */
export async function fetchClosing(date: BusinessDate): Promise<Closing | null> {
  const { data, error } = await requireSupabase()
    .from('daily_closures')
    .select(CLOSING_COLUMNS)
    .eq('business_date', date)
    .maybeSingle();
  if (error) throw error;
  return data ? parseClosing(data) : null;
}

export async function fetchCafeName(): Promise<string | null> {
  const { data, error } = await requireSupabase().from('profiles').select('cafe_name').maybeSingle();
  if (error) throw error;
  return cleanCafeName((data as { cafe_name?: unknown } | null)?.cafe_name);
}

/**
 * Everything the closing screen needs for one day, in parallel: the stored
 * closing if there is one, otherwise the live figures to review.
 */
export async function fetchClosingDay(date: BusinessDate): Promise<ClosingDay> {
  const [closing, report, cafeName] = await Promise.all([
    fetchClosing(date),
    fetchStatsReport({ from: date, to: date, previous: null }),
    fetchCafeName(),
  ]);
  if (closing) return { status: 'closed', closing, cafeName };
  return { status: 'open', summary: summaryFromReport(report, cafeName), cafeName };
}

/** A stored closing (history) with the current café name, in parallel. */
export async function fetchStoredClosing(date: BusinessDate): Promise<StoredClosing> {
  const [closing, cafeName] = await Promise.all([fetchClosing(date), fetchCafeName()]);
  return { closing, cafeName };
}

/** Saves the café name shown on reports (empty = no name). */
export async function saveCafeName(name: string): Promise<string | null> {
  const supabase = requireSupabase();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw Object.assign(new Error('Non authentifié'), { code: '28000' });
  const value = cleanCafeName(name);
  const { data, error } = await supabase
    .from('profiles')
    .update({ cafe_name: value })
    .eq('id', auth.user.id)
    .select('cafe_name')
    .single();
  if (error) throw error;
  return cleanCafeName((data as { cafe_name?: unknown }).cafe_name);
}

/** Newest first, one page at a time. */
export async function fetchClosings(offset = 0, limit = CLOSINGS_PAGE_SIZE): Promise<ClosingListItem[]> {
  const { data, error } = await requireSupabase()
    .from('daily_closures')
    .select(CLOSING_LIST_COLUMNS)
    .order('business_date', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return parseClosingList(data);
}

/**
 * Closes the day the owner reviewed. The server refuses if the day is already
 * closed, or if its sales changed since the review. The stored closing is then
 * read back with its integrity check.
 */
export async function closeDay(summary: ClosingSummary): Promise<Closing> {
  const { error } = await requireSupabase().rpc('close_day', {
    p_business_date: summary.date,
    ...closingExpectation(summary),
  });
  if (error) throw error;
  const closing = await fetchClosing(summary.date);
  if (!closing) throw new Error('Clôture introuvable après enregistrement');
  return closing;
}
