#!/usr/bin/env node
// Measures how much of the app handles money, so the conversion to whole minor units can be planned from facts.
import fs from 'node:fs';
import path from 'node:path';

const schema = fs.readFileSync('src/db/schema.sql', 'utf8').replace(/--[^\n]*/g, '');
const MONEY = /(price|cost|total|amount|balance|paid|limit|refund|value|subtotal|owed|payment|credit)/i;
const NOT_MONEY = /(quantity|qty|points|rate|per_amount|base_units|failures)/i;
const money = [], other = [];
let table = null;
for (const line of schema.split('\n')) {
  const t = line.match(/CREATE TABLE IF NOT EXISTS\s+(\w+)/); if (t) table = t[1];
  const c = line.match(/^\s*(\w+)\s+REAL\b/);
  if (c && table) (MONEY.test(c[1]) && !NOT_MONEY.test(c[1]) ? money : other).push(`${table}.${c[1]}`);
}
const byTable = {};
for (const m of money) { const [t, col] = m.split('.'); (byTable[t] ||= []).push(col); }

const walk = (d) => fs.readdirSync(d).flatMap((f) => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });
const count = (files, re) => files.reduce((n, f) => n + (fs.readFileSync(f, 'utf8').match(re) || []).length, 0);
const filesWith = (files, re) => files.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).length;
const dbFiles = walk('src/db').filter((f) => f.endsWith('.js'));
const uiFiles = [...walk('src/components'), 'src/App.jsx'].filter((f) => f.endsWith('.jsx'));
const testFiles = walk('tests').filter((f) => f.endsWith('.js'));

const site = (files, re) => ({ calls: count(files, new RegExp(re.source, 'g' + re.flags.replace('g', ''))), files: filesWith(files, new RegExp(re.source, re.flags.replace('g', ''))) });
const out = {
  moneyColumns: money.length,
  tablesWithMoney: Object.keys(byTable).length,
  byTable,
  otherDecimalColumns: other,
  codeSites: {
    'hand-rolled rounding: round2( in the data layer': site(dbFiles, /\bround2\(/),
    '.toFixed( (data layer and screens)': site([...dbFiles, ...uiFiles], /\.toFixed\(/),
    'formatMoney( in screens': site(uiFiles, /\bformatMoney\(/),
    'typed price/cost/amount read with Number() in screens': site(uiFiles, /Number\([^)]*(price|cost|amount|paid|limit)[^)]*\)/i),
    'money values written into tests': site(testFiles, /\b(base_price|cost_price|amountPaid|credit_limit|price):/),
  },
};
console.log(JSON.stringify(out, null, 2));
