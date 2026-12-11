import {
  canGoNext,
  comparisonLabel,
  daysBetween,
  formatFrDate,
  lastDays,
  parseFrDate,
  periodContaining,
  periodRangeLabel,
  periodTitle,
  previousLabel,
  shiftPeriod,
  startOfWeek,
  validateRange,
} from './periods';

const TODAY = '2026-12-11'; // a Friday

describe('periods', () => {
  it('counts days with both ends included', () => {
    expect(daysBetween('2026-12-11', '2026-12-11')).toBe(1);
    expect(daysBetween('2026-12-01', '2026-12-31')).toBe(31);
    expect(daysBetween('2025-12-11', '2026-12-11')).toBe(366);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(3); // across the DST change in Europe
  });

  it('starts weeks on Monday', () => {
    expect(startOfWeek('2026-12-11')).toBe('2026-12-07');
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07');
    expect(startOfWeek('2026-12-13')).toBe('2026-12-07'); // Sunday belongs to the week before
  });

  it('day period compares with the day before', () => {
    expect(periodContaining('day', TODAY, TODAY)).toEqual({
      kind: 'day',
      from: TODAY,
      to: TODAY,
      previous: { from: '2026-12-10', to: '2026-12-10' },
    });
    expect(periodContaining('day', '2026-01-01', TODAY).previous).toEqual({ from: '2025-12-31', to: '2025-12-31' });
  });

  it('current week stops at today and compares with the same days of last week', () => {
    expect(periodContaining('week', TODAY, TODAY)).toEqual({
      kind: 'week',
      from: '2026-12-07',
      to: '2026-12-11',
      previous: { from: '2026-11-30', to: '2026-12-04' },
    });
  });

  it('past week is complete', () => {
    const p = periodContaining('week', '2026-12-02', TODAY);
    expect([p.from, p.to]).toEqual(['2026-11-30', '2026-12-06']);
  });

  it('current month stops at today and compares with the same days of last month', () => {
    expect(periodContaining('month', TODAY, TODAY)).toEqual({
      kind: 'month',
      from: '2026-12-01',
      to: '2026-12-11',
      previous: { from: '2026-11-01', to: '2026-11-11' },
    });
  });

  it('month comparison is cut to the length of the previous month', () => {
    const march = periodContaining('month', '2026-03-15', TODAY);
    expect([march.from, march.to]).toEqual(['2026-03-01', '2026-03-31']);
    expect(march.previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodContaining('month', '2026-01-10', TODAY).previous).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('moves to the previous and next period', () => {
    const today = periodContaining('day', TODAY, TODAY);
    expect(shiftPeriod(today, -1, TODAY).from).toBe('2026-12-10');
    const week = periodContaining('week', TODAY, TODAY);
    expect(shiftPeriod(week, -1, TODAY)).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    const month = periodContaining('month', TODAY, TODAY);
    expect(shiftPeriod(month, -1, TODAY)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(shiftPeriod(shiftPeriod(month, -1, TODAY), 1, TODAY)).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-11',
    });
    const january = periodContaining('month', '2026-01-05', TODAY);
    expect(shiftPeriod(january, -1, TODAY)).toMatchObject({ from: '2025-12-01', to: '2025-12-31' });
    const custom = validateRange('01/12/2026', '05/12/2026', TODAY);
    if (!custom.ok) throw new Error('expected ok');
    expect(shiftPeriod(custom.period, -1, TODAY)).toMatchObject({
      from: '2026-11-26',
      to: '2026-11-30',
      previous: null,
    });
  });

  it('never goes into the future', () => {
    expect(canGoNext(periodContaining('day', TODAY, TODAY), TODAY)).toBe(false);
    expect(canGoNext(periodContaining('week', TODAY, TODAY), TODAY)).toBe(false);
    expect(canGoNext(periodContaining('day', '2026-12-10', TODAY), TODAY)).toBe(true);
  });

  it('titles and labels are in French', () => {
    expect(periodTitle(periodContaining('day', TODAY, TODAY), TODAY)).toBe('Aujourd’hui');
    expect(periodTitle(periodContaining('day', '2026-12-10', TODAY), TODAY)).toBe('Hier');
    expect(periodTitle(periodContaining('day', '2026-12-08', TODAY), TODAY)).toBe('Mar. 8 déc. 2026');
    expect(periodTitle(periodContaining('week', TODAY, TODAY), TODAY)).toBe('Cette semaine');
    expect(periodTitle(periodContaining('week', '2026-12-01', TODAY), TODAY)).toBe('Semaine dernière');
    expect(periodTitle(periodContaining('week', '2026-11-20', TODAY), TODAY)).toBe('Semaine du 16 nov. 2026');
    expect(periodTitle(periodContaining('month', TODAY, TODAY), TODAY)).toBe('Ce mois-ci');
    expect(periodTitle(periodContaining('month', '2026-08-03', TODAY), TODAY)).toBe('Août 2026');
    expect(periodRangeLabel(periodContaining('week', TODAY, TODAY), TODAY)).toBe(
      'Du 7 déc. 2026 au 11 déc. 2026 (en cours)',
    );
    expect(periodRangeLabel(periodContaining('day', TODAY, TODAY), TODAY)).toBe('11 déc. 2026');
    expect(comparisonLabel(periodContaining('day', TODAY, TODAY))).toBe('vs veille');
    expect(previousLabel(periodContaining('month', TODAY, TODAY))).toBe('Mois précédent (mêmes jours)');
  });

  it('parses French dates', () => {
    expect(parseFrDate('11/12/2026')).toBe('2026-12-11');
    expect(parseFrDate('1/2/2026')).toBe('2026-02-01');
    expect(parseFrDate(' 01-02-2026 ')).toBe('2026-02-01');
    expect(parseFrDate('31/02/2026')).toBeNull();
    expect(parseFrDate('2026-12-11')).toBeNull();
    expect(parseFrDate('')).toBeNull();
    expect(formatFrDate('2026-02-01')).toBe('01/02/2026');
  });

  it('validates custom ranges', () => {
    expect(validateRange('01/12/2026', '11/12/2026', TODAY)).toEqual({
      ok: true,
      period: { kind: 'custom', from: '2026-12-01', to: '2026-12-11', previous: null },
    });
    expect(validateRange('xx', '11/12/2026', TODAY)).toEqual({
      ok: false,
      error: 'Date de début invalide. Format : JJ/MM/AAAA.',
    });
    expect(validateRange('01/12/2026', '32/12/2026', TODAY)).toMatchObject({ ok: false });
    expect(validateRange('11/12/2026', '01/12/2026', TODAY)).toEqual({
      ok: false,
      error: 'La date de début doit précéder la date de fin.',
    });
    expect(validateRange('01/12/2026', '12/12/2026', TODAY)).toEqual({
      ok: false,
      error: 'La date de fin ne peut pas être dans le futur.',
    });
    expect(validateRange('11/12/2025', '11/12/2026', TODAY)).toMatchObject({ ok: true });
    expect(validateRange('10/12/2025', '11/12/2026', TODAY)).toEqual({
      ok: false,
      error: 'Période trop longue : 366 jours au maximum.',
    });
  });

  it('builds "last N days" ranges', () => {
    expect(lastDays(7, TODAY)).toMatchObject({ from: '2026-12-05', to: TODAY });
    expect(lastDays(30, TODAY)).toMatchObject({ from: '2026-11-12', to: TODAY });
  });
});
