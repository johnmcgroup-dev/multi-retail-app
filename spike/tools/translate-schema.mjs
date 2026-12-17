#!/usr/bin/env node
// SQLite schema -> PostgreSQL schema (mechanical part only).
import fs from 'node:fs';
let sql = fs.readFileSync(process.argv[2], 'utf8');

sql = sql.replace(/\bREAL\b/g, 'NUMERIC'); // exact decimals - what money needs
sql = sql.replace(/DEFAULT \(datetime\('now'\)\)/g, "DEFAULT (to_char(timezone('utc', now()), 'YYYY-MM-DD HH24:MI:SS'))");
// PostgreSQL needs a table to exist before another refers to it; the app never relied on the database
// enforcing these links, so they are left out of this experiment (a real conversion adds them back).
sql = sql.replace(/\s+REFERENCES\s+\w+\s*\(\s*\w+\s*\)/g, '');
sql = sql.replace(/(\w+)\s+COLLATE NOCASE/g, 'lower($1)');

// SQLite gives every table a hidden "rowid" the code sorts by; give each table a real one.
let out = '';
let i = 0;
const re = /CREATE TABLE IF NOT EXISTS\s+\w+\s*\(/g;
let m;
while ((m = re.exec(sql))) {
  let depth = 1, j = re.lastIndex, inComment = false;
  for (; j < sql.length && depth > 0; j++) {
    const c = sql[j];
    if (inComment) { if (c === '\n') inComment = false; continue; }
    if (c === '-' && sql[j + 1] === '-') { inComment = true; continue; }
    if (c === '(') depth++;
    if (c === ')') depth--;
  }
  const close = j - 1; // index of the closing paren
  out += sql.slice(i, close) + ',\n  rowid BIGINT GENERATED ALWAYS AS IDENTITY\n';
  i = close;
  re.lastIndex = j;
}
out += sql.slice(i);
fs.writeFileSync(process.argv[3], out);
console.log('tables with a rowid column added:', (out.match(/rowid BIGINT GENERATED/g) || []).length);
