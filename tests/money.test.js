import { describe, it, expect } from 'vitest';
import { decimalsOf, roundHalfUp, toMinor, toMajor, parseMoney, formatMinor, mulMinor, percentOf, allocate, sumMinor } from '../src/db/money';

describe('how many decimal places each currency has', () => {
  it('knows two, none and three decimal places, and defaults to two', () => {
    expect(decimalsOf('NGN')).toBe(2);
    expect(decimalsOf('USD')).toBe(2);
    expect(decimalsOf('JPY')).toBe(0);
    expect(decimalsOf('IDR')).toBe(0);
    expect(decimalsOf('KWD')).toBe(3);
    expect(decimalsOf('BHD')).toBe(3);
    expect(decimalsOf('XYZ')).toBe(2);
  });
});

describe('why money is whole numbers', () => {
  it('shows the problem with decimals, and that whole minor units do not have it', () => {
    expect(0.1 + 0.2).not.toBe(0.3);                   // the classic mistake
    let decimals = 0, minor = 0;
    for (let i = 0; i < 10; i++) { decimals += 0.1; minor += 10; }
    expect(decimals).not.toBe(1);                      // ten times 0.10 is not exactly 1
    expect(minor).toBe(100);                           // ten times 10 minor units is exactly 100
    expect(toMinor(0.1, 'USD') + toMinor(0.2, 'USD')).toBe(toMinor(0.3, 'USD'));
  });
});

describe('numbers into minor units', () => {
  it('converts, rounding half away from zero and ignoring invisible float error', () => {
    expect(toMinor(12.5, 'NGN')).toBe(1250);
    expect(toMinor(19.99, 'USD')).toBe(1999);
    expect(toMinor(1.005, 'USD')).toBe(101);           // 1.005 * 100 is really 100.49999999999999
    expect(toMinor(0.285, 'USD')).toBe(29);
    expect(toMinor(-2.675, 'USD')).toBe(-268);
    expect(toMinor(1500.4, 'JPY')).toBe(1500);
    expect(toMinor(1500.5, 'JPY')).toBe(1501);
    expect(toMinor(1.2345, 'KWD')).toBe(1235);
    expect(Object.is(toMinor(-0.001, 'USD'), 0)).toBe(true); // never -0
  });

  it('refuses things that are not amounts', () => {
    for (const bad of [NaN, Infinity, 'abc', undefined]) expect(() => toMinor(bad, 'USD')).toThrow(/valid amount/);
    expect(() => toMinor(1e18, 'USD')).toThrow(/too large/);
  });

  it('turns minor units back into a number for display', () => {
    expect(toMajor(125050, 'NGN')).toBe(1250.5);
    expect(toMajor(1500, 'JPY')).toBe(1500);
    expect(toMajor(1250, 'KWD')).toBe(1.25);
  });
});

describe('what a person types', () => {
  it('reads amounts exactly', () => {
    expect(parseMoney('1250.50', 'NGN')).toBe(125050);
    expect(parseMoney('1,250.50', 'NGN')).toBe(125050);
    expect(parseMoney(' 1250.5 ', 'NGN')).toBe(125050);
    expect(parseMoney('.5', 'USD')).toBe(50);
    expect(parseMoney('5.', 'USD')).toBe(500);
    expect(parseMoney('0', 'USD')).toBe(0);
    expect(parseMoney('1500', 'JPY')).toBe(1500);
    expect(parseMoney('1.25', 'KWD')).toBe(1250);
    expect(parseMoney('9007199254740.99', 'USD')).toBe(900719925474099); // near the limit, still exact
  });

  it('refuses what it cannot read exactly, instead of rounding someone\'s money', () => {
    expect(() => parseMoney('', 'USD')).toThrow(/Enter an amount/);
    expect(() => parseMoney('abc', 'USD')).toThrow(/not an amount/);
    expect(() => parseMoney('1,25', 'USD')).toThrow(/not an amount/);     // not a valid thousands group
    expect(() => parseMoney('1.2.3', 'USD')).toThrow(/not an amount/);
    expect(() => parseMoney('$5', 'USD')).toThrow(/not an amount/);
    expect(() => parseMoney('.', 'USD')).toThrow(/not an amount/);
    expect(() => parseMoney('10.005', 'USD')).toThrow(/at most 2 decimal places/);
    expect(() => parseMoney('10.5', 'JPY')).toThrow(/no decimal places/);
    expect(() => parseMoney('1.2345', 'KWD')).toThrow(/at most 3 decimal places/);
    expect(() => parseMoney('-5', 'USD')).toThrow(/cannot be negative/);
    expect(() => parseMoney('9999999999999999', 'USD')).toThrow(/too large/);
  });

  it('allows a negative amount only when asked (adjustments)', () => {
    expect(parseMoney('-5.25', 'USD', { allowNegative: true })).toBe(-525);
    expect(Object.is(parseMoney('-0', 'USD', { allowNegative: true }), 0)).toBe(true);
  });

  it('reads back what it prints', () => {
    for (const [minor, code] of [[125050, 'NGN'], [5, 'USD'], [0, 'USD'], [1500, 'JPY'], [1250, 'KWD'], [99, 'EUR']]) {
      expect(parseMoney(formatMinor(minor, code).replace(/^\D+/, ''), code)).toBe(minor);
    }
  });
});

describe('printing money', () => {
  it('shows the symbol, the right decimal places and the sign', () => {
    expect(formatMinor(125050, 'NGN')).toBe('₦1250.50');
    expect(formatMinor(5, 'USD')).toBe('$0.05');
    expect(formatMinor(0, 'USD')).toBe('$0.00');
    expect(formatMinor(-5, 'USD')).toBe('-$0.05');
    expect(formatMinor(1500, 'JPY')).toBe('¥1500');
    expect(formatMinor(1250, 'KWD')).toBe('KWD1.250');
    expect(formatMinor(1, 'KWD')).toBe('KWD0.001');
  });
});

describe('arithmetic that stays whole', () => {
  it('multiplies a price by a quantity and rounds once', () => {
    expect(mulMinor(333, 3)).toBe(999);
    expect(mulMinor(1999, 0.5)).toBe(1000);            // 999.5 rounds up
    expect(mulMinor(1001, 0.5)).toBe(501);             // 500.5 rounds up
    expect(mulMinor(-1001, 0.5)).toBe(-501);           // half away from zero
    expect(mulMinor(1250, 0)).toBe(0);
    expect(mulMinor(10, 3)).toBe(30);
  });

  it('takes a percentage, exactly, even of very large amounts', () => {
    expect(percentOf(10000, 1500)).toBe(1500);         // 15% of 100.00
    expect(percentOf(999, 750)).toBe(75);              // 7.5% of 9.99 = 74.925 -> 75
    expect(percentOf(1, 5000)).toBe(1);                // 50% of 1 = 0.5 -> 1 (half away from zero)
    expect(percentOf(-999, 750)).toBe(-75);
    expect(percentOf(0, 1500)).toBe(0);
    expect(percentOf(900000000000000, 1500)).toBe(135000000000000); // 9 trillion in minor units, no precision lost
  });

  it('adds', () => {
    expect(sumMinor([100, 250, 1])).toBe(351);
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 5])).toThrow(/too large/);
  });
});

describe('splitting an amount between people', () => {
  it('never loses or invents a minor unit', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(100, [1, 2])).toEqual([33, 67]);
    expect(allocate(5, [1, 1, 1, 1])).toEqual([2, 1, 1, 1]);
    expect(allocate(0, [1, 2])).toEqual([0, 0]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocate(7, [0, 1])).toEqual([0, 7]);       // a share of nothing gets nothing
    expect(allocate(1, [1, 1, 1])).toEqual([1, 0, 0]);
  });

  it('always adds back up to the total (500 random splits)', () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 500; i++) {
      const total = Math.floor(rnd() * 1e9) * (rnd() < 0.2 ? -1 : 1);
      const weights = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.floor(rnd() * 1000));
      if (weights.every((w) => w === 0)) continue;
      const parts = allocate(total, weights);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      parts.forEach((p, k) => { if (weights[k] === 0) expect(p).toBe(0); });
    }
  });

  it('refuses a split that makes no sense', () => {
    expect(() => allocate(100, [])).toThrow(/Nothing to split/);
    expect(() => allocate(100, [0, 0])).toThrow(/more than zero/);
    expect(() => allocate(100, [1, -1])).toThrow(/negative/);
  });
});

describe('rounding', () => {
  it('rounds half away from zero', () => {
    expect([0.5, 1.5, 2.5, -0.5, -1.5, -2.5, 2.4, 2.6].map(roundHalfUp)).toEqual([1, 2, 3, -1, -2, -3, 2, 3]);
  });
});

describe('plain text for spreadsheets', () => {
  it('prints exact decimals with no symbol', async () => {
    const { toPlain } = await import('../src/db/money');
    expect(toPlain(125050, 'NGN')).toBe('1250.50');
    expect(toPlain(5, 'USD')).toBe('0.05');
    expect(toPlain(-5, 'USD')).toBe('-0.05');
    expect(toPlain(1500, 'JPY')).toBe('1500');
    expect(toPlain(1250, 'KWD')).toBe('1.250');
    expect(toPlain(0, 'USD')).toBe('0.00');
  });
});
