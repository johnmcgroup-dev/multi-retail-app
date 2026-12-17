import { getCurrencyMeta, formatMinor } from './currency';

// Money, done safely.
//
// RULE: an amount of money is a WHOLE NUMBER of the currency's smallest unit (its "minor unit": kobo for naira,
// cents for dollars and euros, whole yen), always kept together with its currency code. Computers cannot store
// decimals like 0.1 exactly (0.1 + 0.2 comes out as 0.30000000000000004), so decimals are only ever used at the very
// edges: what a person types, what is printed. Everything in between is whole numbers, which are exact.
//
//   NGN 1,250.50  is stored as  125050   (and 'NGN')
//   JPY 1,500     is stored as  1500     (yen have no smaller unit)
//   KWD 1.250     is stored as  1250     (dinars have three decimal places)
//
// ROUNDING RULE: whenever a calculation produces a fraction of a minor unit (a price times a quantity, a percentage,
// half of an odd amount), it is rounded ONCE, half away from zero (so 0.5 becomes 1 and -0.5 becomes -1), and the
// result is a whole number again. Never round partway through a calculation and then again at the end.

export const decimalsOf = (code) => getCurrencyMeta(code).decimals;
const factorOf = (code) => 10 ** decimalsOf(code);

function assertSafe(n, what = 'amount') {
  if (!Number.isSafeInteger(n)) throw new Error(`That ${what} is too large to handle safely.`);
  return n;
}

// Round half away from zero. Rounding to 15 significant digits first removes the invisible error in
// numbers such as 1.005 * 100 (which is really 100.49999999999999).
export function roundHalfUp(x) {
  if (!Number.isFinite(x)) throw new Error('Not a valid number.');
  const clean = Number(x.toPrecision(15));
  return clean < 0 ? -Math.round(-clean) : Math.round(clean);
}

// A decimal number in major units (12.5 naira) -> whole minor units (1250). For values that arrive as numbers.
export function toMinor(major, code) {
  const n = Number(major);
  if (!Number.isFinite(n)) throw new Error('Not a valid amount.');
  return assertSafe(roundHalfUp(n * factorOf(code))) || 0; // `|| 0` turns -0 into 0
}

// Whole minor units -> a decimal number in major units. For display and spreadsheets only, never for arithmetic.
export const toMajor = (minor, code) => minor / factorOf(code);

// What a person types -> whole minor units, exactly (no decimal arithmetic at all). Accepts "1250.5",
// "1,250.50", ".5", "5." and surrounding spaces. Refuses anything it cannot read exactly, including more decimal
// places than the currency has, instead of quietly rounding someone's money.
export function parseMoney(text, code, { allowNegative = false } = {}) {
  const raw = String(text ?? '').trim();
  if (raw === '') throw new Error('Enter an amount.');
  const m = raw.match(/^(-)?((?:\d{1,3}(?:,\d{3})+|\d+)?)(?:\.(\d*))?$/);
  if (!m || (m[2] === '' && !m[3])) throw new Error(`"${raw}" is not an amount. Use digits like 1250.50.`);
  const [, neg, whole = '', frac = ''] = m;
  if (neg && !allowNegative) throw new Error('The amount cannot be negative.');
  const d = decimalsOf(code);
  if (frac.length > d) {
    throw new Error(d === 0 ? `${code} has no decimal places.` : `${code} amounts have at most ${d} decimal place${d === 1 ? '' : 's'}.`);
  }
  const wholePart = Number((whole || '0').replace(/,/g, ''));
  const minor = assertSafe(wholePart * 10 ** d + Number((frac + '0'.repeat(d)).slice(0, d) || 0));
  return neg ? -minor || 0 : minor;
}

export { formatMinor };

// A price in minor units times a quantity (which may be fractional) -> minor units, rounded once.
export const mulMinor = (minorPerUnit, quantity) => assertSafe(roundHalfUp(minorPerUnit * quantity)) || 0;

// A percentage of an amount. The rate is in basis points (1% = 100, 7.5% = 750), so it is a whole number too.
// Uses exact big-number arithmetic: amount x rate can be larger than a normal number holds exactly.
export function percentOf(minor, basisPoints) {
  const num = BigInt(minor) * BigInt(Math.round(basisPoints));
  const neg = num < 0n;
  const q = ((neg ? -num : num) * 2n + 10000n) / 20000n; // half away from zero
  return assertSafe(Number(neg ? -q : q)) || 0;
}

// Splits an amount into parts in proportion to `weights`, and the parts ALWAYS add up to exactly the amount
// (no minor unit is ever lost or invented). The leftovers go one at a time to the parts that were rounded down
// the most. Used for commissions, shared payouts and anything split between several parties.
export function allocate(total, weights) {
  if (!Array.isArray(weights) || weights.length === 0) throw new Error('Nothing to split between.');
  const w = weights.map((x) => BigInt(Math.round(x)));
  if (w.some((x) => x < 0n)) throw new Error('Shares cannot be negative.');
  const sumW = w.reduce((a, b) => a + b, 0n);
  if (sumW === 0n) throw new Error('Shares must add up to more than zero.');
  const neg = total < 0;
  const T = BigInt(Math.abs(total));
  const base = w.map((x) => (T * x) / sumW);
  const remainders = w.map((x, i) => ({ i, r: (T * x) % sumW }));
  let left = Number(T - base.reduce((a, b) => a + b, 0n));
  remainders.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  const out = base.map(Number);
  for (let k = 0; k < left; k++) out[remainders[k].i] += 1;
  return out.map((x) => (neg ? -x : x) || 0);
}

export const sumMinor = (amounts) => assertSafe(amounts.reduce((a, b) => a + b, 0));

// ---- strict checks for the data layer ----
// Every function that stores or compares money takes WHOLE MINOR UNITS. A screen that forgot to convert what the
// person typed would otherwise silently be 100 times out, so anything that is not a whole number is refused loudly.
export function assertMinor(n, label = 'Amount') {
  if (!Number.isSafeInteger(n)) {
    throw new Error(`${label} must be a whole number of the smallest currency unit (a program error: screens must convert typed amounts first).`);
  }
  return n;
}

export function nonNegMinor(value, label = 'Amount') {
  const n = Number(value);
  if (Number.isFinite(n) && n < 0) throw new Error(`${label} cannot be negative.`);
  return assertMinor(n, label);
}

// Blank means "none" (for example no credit limit).
export function minorOrNull(value, label = 'Amount') {
  if (value === '' || value === null || value === undefined) return null;
  return nonNegMinor(value, label);
}

// Loyalty points earned for an amount paid. The rate is points per MAJOR unit (0.1 = one point per 10 naira).
// Rounded to 12 significant digits first so 30000 x 0.1 / 100 is exactly 30, not 29.999999999999996.
export function pointsFor(paidMinor, ratePerMajor, code) {
  return Math.floor(Number(((paidMinor * ratePerMajor) / factorOf(code)).toPrecision(12)));
}

export const oneMajorUnit = (code) => factorOf(code);

// Whole minor units -> plain decimal text with no symbol, for spreadsheets: 125050 NGN -> "1250.50", 1500 JPY -> "1500".
export function toPlain(minor, code) {
  const d = decimalsOf(code);
  const n = Number(minor) || 0;
  const abs = Math.abs(n);
  const f = 10 ** d;
  return `${n < 0 ? '-' : ''}${Math.trunc(abs / f)}${d ? `.${String(abs % f).padStart(d, '0')}` : ''}`;
}

// What a money box does with what was typed: nothing typed = none (null); a readable amount = whole minor units;
// anything else = NaN plus a message to show. NaN can never be mistaken for zero by the data layer (it refuses it).
export function interpretMoneyText(text, code) {
  if (String(text ?? '').trim() === '') return { value: null, problem: '' };
  try { return { value: parseMoney(text, code), problem: '' }; } catch (err) { return { value: NaN, problem: err.message }; }
}
