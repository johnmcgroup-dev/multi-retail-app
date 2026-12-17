// GENERATED from src/db/csv.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
// A small, careful CSV reader and writer (RFC 4180): quoted cells, commas and line
// breaks inside quotes, doubled quotes, Windows/Unix line endings, a leading BOM, and
// the semicolon or tab separators that spreadsheets in some countries use.

function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  let best = ',';
  let bestCount = -1;
  for (const d of [',', ';', '\t']) {
    const n = firstLine.split(d).length - 1;
    if (n > bestCount) { best = d; bestCount = n; }
  }
  return best;
}

// Returns an array of rows (arrays of text). Blank lines are KEPT as [''] so that a
// row's position in the result matches its row number in a spreadsheet.
export function parseCsv(input) {
  let s = String(input ?? '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const delimiter = detectDelimiter(s);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell); cell = '';
    } else if (ch === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows) {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// A spreadsheet treats a cell that STARTS with = + - @ as a formula, and can run it
// when the file is opened. Any TEXT we write that starts that way gets a leading
// apostrophe (which spreadsheets show as plain text); reading removes it again.
export const safeText = (value) => {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};
export const unprotect = (value) => (/^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value);
