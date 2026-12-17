// The app's SQL was written for SQLite. This turns the handful of SQLite-only habits into
// their PostgreSQL equivalents at the moment a query is sent, so thousands of lines of SQL
// do not have to be edited one by one. A real conversion would fix the SQL itself.
const NOW = "to_char(timezone('utc', now()), 'YYYY-MM-DD HH24:MI:SS')";

export function translateSql(sql) {
  let s = sql;
  s = s.replace(/datetime\('now'\)/g, NOW);
  // dates are stored as 'YYYY-MM-DD HH:MM:SS' text, so date(x) is just its first 10 characters
  s = s.replace(/\bdate\(([^()]+)\)/g, 'substr($1, 1, 10)');
  // SQLite's LIKE ignores case; PostgreSQL's does not
  s = s.replace(/([\w.]+)\s+LIKE\s+(\?|\$\d+)\s+COLLATE NOCASE/gi, '$1 ILIKE $2');
  s = s.replace(/ORDER BY ([\w.]+) COLLATE NOCASE/gi, 'ORDER BY lower($1)');
  s = s.replace(/\s+COLLATE NOCASE/gi, '');
  s = s.replace(/\bIFNULL\(/gi, 'COALESCE(');
  s = s.replace(/LOWER\(\?\)/gi, 'LOWER(?::text)');
  // ?, ?, ?  ->  $1, $2, $3
  let n = 0;
  return s.replace(/\?/g, () => `$${++n}`);
}
