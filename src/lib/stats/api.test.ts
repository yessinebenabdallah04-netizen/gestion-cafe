/**
 * The statistics screens make exactly one request per period, to the
 * stats_report function (never a direct table read), and check the answer.
 */
import { fetchStatsReport } from './api';
import { statsErrorMessage, STATS_MESSAGES } from './messages';
import { ReportFormatError } from './report';

const mockCalls: { fn: string; args: unknown }[] = [];
let mockResult: { data: unknown; error: unknown } = { data: null, error: null };

jest.mock('@/lib/supabase', () => ({
  requireSupabase: () => ({
    rpc: (fn: string, args: unknown) => {
      mockCalls.push({ fn, args });
      return Promise.resolve(mockResult);
    },
    from: () => {
      throw new Error('statistics must not read tables directly');
    },
  }),
}));

const empty = {
  from: '2026-12-11',
  to: '2026-12-11',
  totals: { revenue: 0, sales: 0, items: 0, cancelled: 0 },
  previous: { from: '2026-12-10', to: '2026-12-10', revenue: 0, sales: 0, items: 0, cancelled: 0 },
  days: [],
  hours: [],
  products: [],
  categories: [],
};

beforeEach(() => {
  mockCalls.length = 0;
  mockResult = { data: empty, error: null };
});

describe('stats api', () => {
  it('calls stats_report once with the period and its comparison period', async () => {
    await fetchStatsReport({
      from: '2026-12-01',
      to: '2026-12-11',
      previous: { from: '2026-11-01', to: '2026-11-11' },
    });
    expect(mockCalls).toEqual([
      {
        fn: 'stats_report',
        args: { p_from: '2026-12-01', p_to: '2026-12-11', p_prev_from: '2026-11-01', p_prev_to: '2026-11-11' },
      },
    ]);
  });

  it('lets the server choose the comparison for custom ranges', async () => {
    await fetchStatsReport({ from: '2026-12-01', to: '2026-12-05', previous: null });
    expect(mockCalls[0].args).toEqual({ p_from: '2026-12-01', p_to: '2026-12-05', p_prev_from: null, p_prev_to: null });
  });

  it('throws server errors and malformed answers', async () => {
    mockResult = { data: null, error: { code: '22023', message: 'Période trop longue : 366 jours au maximum' } };
    await expect(fetchStatsReport({ from: '2024-01-01', to: '2026-12-11', previous: null })).rejects.toMatchObject({
      code: '22023',
    });
    mockResult = { data: { ...empty, totals: null }, error: null };
    await expect(fetchStatsReport({ from: '2026-12-11', to: '2026-12-11', previous: null })).rejects.toBeInstanceOf(
      ReportFormatError,
    );
  });
});

describe('statsErrorMessage', () => {
  it('explains each failure in French', () => {
    expect(statsErrorMessage(new TypeError('Failed to fetch'))).toBe(STATS_MESSAGES.network);
    expect(statsErrorMessage({ code: '22023', message: 'Période trop longue : 366 jours au maximum' })).toBe(
      'Période trop longue : 366 jours au maximum.',
    );
    expect(statsErrorMessage({ code: '28000', message: 'Non authentifié' })).toBe(STATS_MESSAGES.session);
    expect(statsErrorMessage({ code: 'PGRST301' })).toBe(STATS_MESSAGES.session);
    expect(statsErrorMessage(new ReportFormatError('x'))).toBe(STATS_MESSAGES.format);
    expect(statsErrorMessage({ code: 'XX000', message: 'internal' })).toBe(STATS_MESSAGES.unknown);
    expect(statsErrorMessage(null)).toBe(STATS_MESSAGES.unknown);
  });

  it('never calls gross revenue a profit', () => {
    expect(STATS_MESSAGES.grossRevenue).toContain('brut');
    expect(STATS_MESSAGES.grossRevenue).toContain('pas le bénéfice');
  });
});
