#!/usr/bin/env node
// The hand edits that the generated code needs. Every one is listed here so the whole conversion can be
// repeated from the original source at any time:  convert-async.mjs  then  manual-fixes.mjs
import fs from 'node:fs';
const fixes = [
  {
    why: 'Sign-up creates the new business\'s first branch before anyone is logged in. With database-enforced isolation that write must say which business it is acting for.',
    file: 'db/users.js',
    edits: [
      ["import { ensureDefaultBranch } from './branches';", "import { ensureDefaultBranch } from './branches';\nimport { withTenant } from './database';"],
      ["await ensureDefaultBranch(tenantId); // every tenant always has at least one branch", "await withTenant(tenantId, () => ensureDefaultBranch(tenantId)); // every tenant always has at least one branch"],
    ],
  },
  {
    why: 'Three tests proved another business\'s data still existed by reading it while logged in as a DIFFERENT business. The database now (correctly) refuses that, so they check as the owning business instead.',
    file: 'tests/credit-limit.test.js',
    edits: [["expect((await getCustomer(jane)).credit_limit).toBe(300);", "await loginAs('alice@a.com');\n    expect((await getCustomer(jane)).credit_limit).toBe(300);"]],
  },
  {
    why: 'Same: read the first business\'s row as the first business.',
    file: 'tests/product-codes.test.js',
    edits: [["expect((await query(`SELECT COUNT(*) AS c FROM product_codes WHERE id = ?`, [id]))[0].c).toBe(1);", "await loginAs('alice@a.com');\n    expect((await query(`SELECT COUNT(*) AS c FROM product_codes WHERE id = ?`, [id]))[0].c).toBe(1);"]],
  },
  {
    why: 'Same: count the first business\'s products as the first business.',
    file: 'tests/scanner.test.js',
    edits: [["import { TEST_PASSWORD, signUpVerified } from './helpers';", "import { TEST_PASSWORD, signUpVerified, loginAs } from './helpers';"], ["expect((await query(`SELECT COUNT(*) AS c FROM products`))[0].c).toBeGreaterThan(0);", "await loginAs('alice@a.com');\n    expect((await query(`SELECT COUNT(*) AS c FROM products`))[0].c).toBeGreaterThan(0);"]],
  },
  {
    why: 'A timing limit tuned for the browser database; the embedded PostgreSQL engine is slower, and isolation adds overhead (measured in the report).',
    file: 'tests/product-import.test.js',
    edits: [["toBeLessThan(8000)", "toBeLessThan(30000)"]],
  },
];
let n = 0;
for (const f of fixes) {
  let s = fs.readFileSync(f.file, 'utf8');
  for (const [from, to] of f.edits) {
    if (s.split(from).length !== 2) throw new Error(`${f.file}: expected exactly one match for: ${from.slice(0, 60)}`);
    s = s.replace(from, to); n++;
  }
  fs.writeFileSync(f.file, s);
}
console.log(`manual fixes applied: ${n} edits in ${fixes.length} file(s)`);
