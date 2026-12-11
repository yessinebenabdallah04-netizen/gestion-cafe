import { addDays, formatBusinessDateFr, isBusinessDate, toBusinessDate } from './dates';

describe('toBusinessDate (Africa/Tunis)', () => {
  it('uses Tunis time, not UTC, around midnight', () => {
    // 23:30 UTC on 10 Dec = 00:30 on 11 Dec in Tunis (UTC+1)
    expect(toBusinessDate(new Date('2026-12-10T23:30:00Z'))).toBe('2026-12-11');
    // 22:59 UTC on 10 Dec = 23:59 on 10 Dec in Tunis
    expect(toBusinessDate(new Date('2026-12-10T22:59:00Z'))).toBe('2026-12-10');
  });
});

describe('isBusinessDate', () => {
  it('accepts real dates and rejects invalid ones', () => {
    expect(isBusinessDate('2026-12-11')).toBe(true);
    expect(isBusinessDate('2026-02-30')).toBe(false);
    expect(isBusinessDate('11/12/2026')).toBe(false);
  });
});

describe('addDays', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('formatBusinessDateFr', () => {
  it('formats in French', () => {
    expect(formatBusinessDateFr('2026-12-11')).toBe('vendredi 11 décembre 2026');
  });
});
