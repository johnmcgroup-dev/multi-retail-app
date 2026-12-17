#!/usr/bin/env node
// Converts the browser app's data layer from "instant" (synchronous) database access to
// asynchronous access, the way a server database needs it, and does the same to the tests.
//
// How it decides: a function must become async if it talks to the database, or calls any
// function that must be async - repeated until nothing changes. Then every function that
// must be async gets the keyword, and every call to one gets an `await`.
// Things a machine cannot safely decide (a lookup inside .filter(), for example) are not
// guessed at: they are listed for a person to fix.
//
//   node tools/convert-async.mjs <project root> <spike folder>

import { parse } from 'acorn';
import MagicString from 'magic-string';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT = path.resolve(process.argv[2]);
const SPIKE = path.resolve(process.argv[3]);

const EXCLUDED_DB = new Set(['database.js', 'migrations.js', 'backup.js', 'backupFormat.js', 'images.js']);
const TESTS = ['audit', 'auth', 'credit-limit', 'lowstock', 'multibranch', 'product-codes', 'product-import', 'profit',
  'purchases', 'returns', 'sale-atomic', 'scanner', 'search', 'verification'];
// Functions that are asynchronous by nature in the new world.
const SEEDS = {
  'database.js': ['query', 'run', 'runBatch', 'runUnsaved', 'saveToDisk', 'initDatabase'],
  'images.js': ['removeImage'], // pictures move to cloud file storage
};
const ORDER_SENSITIVE = new Set(['filter', 'find', 'findIndex', 'findLast', 'some', 'every', 'reduce', 'reduceRight', 'sort', 'forEach', 'flatMap']);

// ---------- read every file ----------
const files = new Map(); // absolute path -> record
function load(file, kind) {
  const code = fs.readFileSync(file, 'utf8');
  const ast = parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  files.set(file, { file, kind, code, ast, fns: [], localFns: new Map(), imports: new Map(), exports: new Map(), stats: { asyncAdded: 0, awaitsAdded: 0, promiseAll: 0, expectRewritten: 0 } });
}
for (const f of fs.readdirSync(path.join(PROJECT, 'src/db')).filter((f) => f.endsWith('.js') && !EXCLUDED_DB.has(f))) load(path.join(PROJECT, 'src/db', f), 'db');
for (const t of TESTS) load(path.join(PROJECT, 'tests', `${t}.test.js`), 'test');
load(path.join(PROJECT, 'tests/helpers.js'), 'test');

// ---------- a tiny AST walker ----------
const isNode = (v) => v && typeof v === 'object' && typeof v.type === 'string';
function walk(node, enter, exit, ancestors = []) {
  const skip = enter?.(node, ancestors);
  if (skip !== false) {
    ancestors.push(node);
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) v.forEach((c) => isNode(c) && walk(c, enter, exit, ancestors));
      else if (isNode(v)) walk(v, enter, exit, ancestors);
    }
    ancestors.pop();
  }
  exit?.(node, ancestors);
}
const isFn = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';
const resolveSpec = (from, spec) => {
  if (!spec.startsWith('.')) return null;
  const p = path.resolve(path.dirname(from), spec);
  return path.extname(p) ? p : `${p}.js`;
};
const base = (f) => path.basename(f);

// ---------- discover functions, imports, exports ----------
for (const rec of files.values()) {
  walk(rec.ast, (node, anc) => {
    if (node.type === 'ImportDeclaration') {
      const from = resolveSpec(rec.file, node.source.value);
      if (from) for (const s of node.specifiers) rec.imports.set(s.local.name, { file: from, name: s.type === 'ImportSpecifier' ? s.imported.name : 'default' });
    }
    if (isFn(node)) {
      const parent = anc[anc.length - 1];
      let name = null;
      if (node.type === 'FunctionDeclaration') name = node.id?.name;
      else if (parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') name = parent.id.name;
      const info = { node, name, rec, isAsync: node.async };
      rec.fns.push(info);
      if (name && !rec.localFns.has(name)) rec.localFns.set(name, info);
      const exported = anc.some((a) => a.type === 'ExportNamedDeclaration');
      if (exported && name) rec.exports.set(name, info);
    }
  });
}
const infoOf = new Map();
for (const rec of files.values()) for (const f of rec.fns) infoOf.set(f.node, f);

// ---------- which function does a call refer to? ----------
function targetOf(rec, call) {
  if (call.callee.type !== 'Identifier') return null;
  const n = call.callee.name;
  const imp = rec.imports.get(n);
  if (imp) {
    if (SEEDS[base(imp.file)]?.includes(imp.name)) return { seed: true };
    return files.get(imp.file)?.exports.get(imp.name) || null;
  }
  return rec.localFns.get(n) || null;
}
const isAsyncTarget = (t) => !!t && (t.seed || t.isAsync);

// calls made by a function itself (not by functions nested inside it)
function directCalls(info) {
  const out = [];
  const body = info.node.body;
  walk(body, (n) => {
    if (isFn(n)) return false;
    if (n.type === 'CallExpression') out.push(n);
  });
  return out;
}

// ---------- the main loop: spread "async" until nothing changes ----------
let changed = true;
while (changed) {
  changed = false;
  for (const rec of files.values()) {
    for (const info of rec.fns) {
      if (info.isAsync) continue;
      const needs = directCalls(info).some((c) => {
        if (isAsyncTarget(targetOf(rec, c))) return true;
        // rows.map(async (r) => ...) will be wrapped in Promise.all, which needs an await here
        const cb = c.arguments[0];
        return c.callee.type === 'MemberExpression' && c.callee.property.name === 'map' && cb && isFn(cb) && infoOf.get(cb)?.isAsync;
      });
      if (needs) { info.isAsync = true; changed = true; }
    }
  }
}

// ---------- expect(() => f()).toThrow(..)  ->  await expect(f()).rejects.toThrow(..) ----------
function expectRewrites(rec) {
  const arrows = new Map(); // arrow node -> {expectCall, statement}
  walk(rec.ast, (node, anc) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'expect') return;
    const arg = node.arguments[0];
    if (!arg || arg.type !== 'ArrowFunctionExpression' || arg.body.type !== 'CallExpression') return;
    if (!isAsyncTarget(targetOf(rec, arg.body))) return;
    const stmt = [...anc].reverse().find((a) => a.type === 'ExpressionStatement');
    arrows.set(arg, { expectCall: node, stmt });
  });
  return arrows;
}

// ---------- rewrite every file ----------
const manual = [];
const lineOf = (rec, pos) => rec.code.slice(0, pos).split('\n').length;
const outDir = (rec) => path.join(SPIKE, rec.kind === 'db' ? 'db' : 'tests');

for (const rec of files.values()) {
  const s = new MagicString(rec.code);
  const rewrites = expectRewrites(rec);
  const skipAwait = new Set([...rewrites.keys()].map((a) => a.body));

  walk(rec.ast, (node, anc) => {
    const parent = anc[anc.length - 1];

    if (isFn(node)) {
      const info = infoOf.get(node);
      if (rewrites.has(node)) {
        const { expectCall, stmt } = rewrites.get(node);
        s.remove(node.start, node.body.start);        // drop "() => "
        s.appendLeft(expectCall.end, '.rejects');       // expect(f()).rejects
        if (stmt) s.appendLeft(stmt.start, 'await ');
        rec.stats.expectRewritten++;
      } else if (info.isAsync && !node.async) {
        if (parent?.type === 'Property' && parent.method) manual.push(`${path.relative(PROJECT, rec.file)}:${lineOf(rec, node.start)}  object method needs 'async' by hand`);
        else s.appendLeft(node.start, 'async ');
        rec.stats.asyncAdded++;
        // a callback that now returns a promise is wrong for these array helpers
        if (parent?.type === 'CallExpression' && parent.callee.type === 'MemberExpression' && ORDER_SENSITIVE.has(parent.callee.property.name) && parent.arguments.includes(node)) {
          manual.push(`${path.relative(PROJECT, rec.file)}:${lineOf(rec, node.start)}  async lookup inside .${parent.callee.property.name}() - restructure by hand`);
        }
      }
      return;
    }

    if (node.type === 'CallExpression') {
      node._wrap = 0;
      const cb = node.arguments[0];
      // .map(async cb) -> await Promise.all(x.map(async cb))
      if (node.callee.type === 'MemberExpression' && node.callee.property.name === 'map' && cb && isFn(cb) && infoOf.get(cb)?.isAsync) {
        const paren = parent?.type === 'MemberExpression' && parent.object === node;
        s.appendLeft(node.start, paren ? '(await Promise.all(' : 'await Promise.all(');
        node._close = paren ? '))' : ')';
        rec.stats.promiseAll++;
      }
      const t = targetOf(rec, node);
      if (isAsyncTarget(t) && !skipAwait.has(node) && parent?.type !== 'AwaitExpression') {
        // already handed to expect(...).rejects / .resolves, or used as a promise chain: leave it alone
        const asExpectArg = parent?.type === 'CallExpression' && parent.callee.type === 'Identifier' && parent.callee.name === 'expect' && parent.arguments[0] === node;
        const chain = (a) => { const g = anc[anc.length - 2]; return g?.type === 'MemberExpression' && ['rejects', 'resolves'].includes(g.property.name); };
        const promiseChain = parent?.type === 'MemberExpression' && parent.object === node && ['catch', 'then', 'finally'].includes(parent.property.name);
        if (!(asExpectArg && chain()) && !promiseChain) {
          const needsParens = (parent?.type === 'MemberExpression' && parent.object === node) || (parent?.type === 'CallExpression' && parent.callee === node) || parent?.type === 'TaggedTemplateExpression';
          s.appendLeft(node.start, needsParens ? '(await ' : 'await ');
          node._awaitClose = needsParens ? ')' : '';
          rec.stats.awaitsAdded++;
        }
      }
      // passing a now-async function around as a value (not calling it) is a problem a person must look at
    }

    if (node.type === 'Identifier' && parent && !(parent.type === 'CallExpression' && parent.callee === node)) {
      const asValue = !['ImportSpecifier', 'ImportDefaultSpecifier', 'Property', 'FunctionDeclaration', 'VariableDeclarator', 'ExportSpecifier', 'MemberExpression'].includes(parent.type) || (parent.type === 'MemberExpression' && parent.object === node);
      if (asValue && parent.type !== 'VariableDeclarator') {
        const local = rec.localFns.get(node.name);
        const imp = rec.imports.get(node.name);
        const t = imp ? (SEEDS[base(imp.file)]?.includes(imp.name) ? { seed: true } : files.get(imp.file)?.exports.get(imp.name)) : local;
        if (isAsyncTarget(t) && parent.type !== 'ExportNamedDeclaration' && parent.type !== 'Property') {
          manual.push(`${path.relative(PROJECT, rec.file)}:${lineOf(rec, node.start)}  async function "${node.name}" used as a value - check by hand`);
        }
      }
    }
  }, (node) => {
    if (node.type === 'CallExpression') {
      if (node._awaitClose) s.appendLeft(node.end, node._awaitClose);
      if (node._close) s.appendLeft(node.end, node._close);
    }
  });

  let out = s.toString();
  if (rec.kind === 'test') out = out.replaceAll("'../src/db/", "'../db/");
  const header = `// GENERATED from ${path.relative(PROJECT, rec.file)} by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.\n`;
  fs.writeFileSync(path.join(outDir(rec), path.basename(rec.file)), header + out);
}

// ---------- report ----------
const rows = [...files.values()].map((r) => ({
  file: path.relative(PROJECT, r.file),
  functions: r.fns.length,
  nowAsync: r.fns.filter((f) => f.isAsync && !f.node.async).length,
  alreadyAsync: r.fns.filter((f) => f.node.async).length,
  ...r.stats,
}));
const tot = (k) => rows.reduce((a, r) => a + r[k], 0);
const named = [...files.values()].filter((r) => r.kind === 'db').flatMap((r) => [...r.exports.entries()].map(([n, i]) => ({ file: base(r.file), name: n, nowAsync: i.isAsync && !i.node.async })));
const summary = {
  filesConverted: files.size,
  dbFiles: rows.filter((r) => r.file.startsWith('src')).length,
  testFiles: rows.filter((r) => r.file.startsWith('tests')).length,
  functionsMadeAsync: tot('nowAsync'),
  awaitsInserted: tot('awaitsAdded'),
  promiseAllWrappers: tot('promiseAll'),
  expectRewrites: tot('expectRewritten'),
  exportedFunctions: named.length,
  exportedNowAsync: named.filter((n) => n.nowAsync).length,
  manualItems: manual.length,
};
fs.writeFileSync(path.join(SPIKE, 'report-convert.json'), JSON.stringify({ summary, manual, rows, exportedNowAsync: named.filter((n) => n.nowAsync).map((n) => `${n.file}:${n.name}`) }, null, 2));
console.log(JSON.stringify(summary, null, 2));
if (manual.length) console.log('\nNEEDS A PERSON:\n' + manual.map((m) => '  ' + m).join('\n'));
