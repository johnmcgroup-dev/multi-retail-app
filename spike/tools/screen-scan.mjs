#!/usr/bin/env node
// Counts, for every screen, how many places read the data layer directly. Each one has to become a request.
import fs from 'node:fs';
import path from 'node:path';
const report = JSON.parse(fs.readFileSync('report-convert.json', 'utf8'));
const asyncNames = new Set(report.exportedNowAsync.map((n) => n.split(':')[1]));
const walk = (d) => fs.readdirSync(d).flatMap((f) => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : [p]; });
const screens = [...walk('../src/components'), '../src/App.jsx'].filter((f) => f.endsWith('.jsx'));
const rows = screens.map((f) => {
  const code = fs.readFileSync(f, 'utf8');
  const calls = [...asyncNames].reduce((n, name) => n + (code.match(new RegExp(`\\b${name}\\(`, 'g')) || []).length, 0);
  const handlers = (code.match(/async function |useState\(/g) || []).length;
  const size = calls === 0 ? 'none' : calls <= 3 && handlers <= 4 ? 'S' : calls <= 10 ? 'M' : 'L';
  return { file: path.relative('..', f), calls, handlers, size };
});
const count = (s) => rows.filter((r) => r.size === s).length;
const out = { screens: rows.length, withDataCalls: rows.filter((r) => r.calls > 0).length, totalCalls: rows.reduce((a, r) => a + r.calls, 0), S: count('S'), M: count('M'), L: count('L'),
  biggest: rows.sort((a, b) => b.calls - a.calls).slice(0, 6).map((r) => `${r.file} (${r.calls} calls)`) };
fs.writeFileSync('report-screens.json', JSON.stringify({ summary: out, rows }, null, 2));
console.log(JSON.stringify(out, null, 2));
