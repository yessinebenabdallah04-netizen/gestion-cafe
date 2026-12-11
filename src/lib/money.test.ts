import {
  formatBasisPoints,
  formatMillimes,
  lineTotal,
  MoneyError,
  parseDinarsToMillimes,
  shareBasisPoints,
  sumMillimes,
} from './money';

describe('parseDinarsToMillimes', () => {
  it.each([
    ['1.500', 1500],
    ['1,5', 1500],
    ['2', 2000],
    ['0.001', 1],
    ['12.250 DT', 12250],
    [' 3,000 tnd ', 3000],
    ['0', 0],
  ])('parses %p as %p millimes', (input, expected) => {
    expect(parseDinarsToMillimes(input)).toBe(expected);
  });

  it.each(['', 'abc', '-1', '1.2345', '1.2.3', '1e3'])('rejects %p', (input) => {
    expect(parseDinarsToMillimes(input)).toBeNull();
  });
});

describe('formatMillimes', () => {
  it('formats with 3 decimals and currency', () => {
    expect(formatMillimes(1500)).toBe('1.500 DT');
    expect(formatMillimes(0)).toBe('0.000 DT');
    expect(formatMillimes(1234500)).toBe('1 234.500 DT');
  });

  it('can omit the currency', () => {
    expect(formatMillimes(8500, { withCurrency: false })).toBe('8.500');
  });

  it('refuses non-integer amounts', () => {
    expect(() => formatMillimes(1.5)).toThrow(MoneyError);
  });
});

describe('acceptance criteria from the specification', () => {
  it('3 coffees at 1.500 DT = 4.500 DT', () => {
    expect(lineTotal(3, 1500)).toBe(4500);
  });

  it('2 drinks at 2.000 DT = 4.000 DT', () => {
    expect(lineTotal(2, 2000)).toBe(4000);
  });

  it('both sales total 8.500 DT', () => {
    expect(formatMillimes(sumMillimes([lineTotal(3, 1500), lineTotal(2, 2000)]))).toBe('8.500 DT');
  });
});

describe('lineTotal', () => {
  it('rejects zero, negative or fractional quantities', () => {
    expect(() => lineTotal(0, 1500)).toThrow(MoneyError);
    expect(() => lineTotal(-1, 1500)).toThrow(MoneyError);
    expect(() => lineTotal(1.5, 1500)).toThrow(MoneyError);
  });
});

describe('shareBasisPoints', () => {
  it('computes integer shares, rounded half up', () => {
    expect(shareBasisPoints(4500, 8500)).toBe(5294); // 52.941 %
    expect(shareBasisPoints(4000, 8500)).toBe(4706); // 47.058 %
    expect(shareBasisPoints(1, 3)).toBe(3333);
    expect(shareBasisPoints(2, 3)).toBe(6667);
  });

  it('returns 0 for products without sales or empty days', () => {
    expect(shareBasisPoints(0, 8500)).toBe(0);
    expect(shareBasisPoints(0, 0)).toBe(0);
  });

  it('formats basis points', () => {
    expect(formatBasisPoints(5294)).toBe('52.94 %');
    expect(formatBasisPoints(5)).toBe('0.05 %');
    expect(formatBasisPoints(10000)).toBe('100.00 %');
  });
});
