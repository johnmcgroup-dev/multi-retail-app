# Technical spike report: moving the data layer online

**Question:** can the app's existing data layer move from a browser database to a server database (PostgreSQL) without a rewrite, with each business's data kept apart by the database itself, and what will it really cost?

**Short answer:** yes. The data layer converted almost entirely by machine, all of its tests pass against PostgreSQL, and database-enforced isolation works. The remaining cost is not the data layer. It is the screens, the money model, the real schema, accounts on a server, and hosting and security work. Details and numbers below.

## What was done

1. **A conversion tool** (`tools/convert-async.mjs`) reads the real code, works out which functions must wait for the database (directly, or by calling one that does, repeated until nothing changes), then adds `async` and `await`. It does the same to the tests. It lists anything it cannot safely decide instead of guessing.
2. **A PostgreSQL adapter** (`db/database.js`) with the same few functions the app already uses, plus a SQL translator for SQLite habits and a schema translator.
3. **Row-level security** generated from the schema (`tools/generate-rls.mjs`): the database refuses to show or accept another business's rows. The suite was run again as a restricted database role.
4. **A small web server** (`server/app.js`) over the converted code, tested over real HTTP, including concurrent requests.
5. **One screen** (Low Stock) converted to the asynchronous style, plus a scan of every screen.

The engine used is the embedded PostgreSQL (PGlite): real PostgreSQL code, but not a network server. A real server was not available on the machine used (see "Not tested").

## Results

| Measure | Result |
|---|---|
| Files converted | 41 (26 data-layer, 15 test files) |
| Functions made async | 161 (72 of the 182 exported functions change shape) |
| `await`s inserted | 981, plus 5 `Promise.all` wrappers and 6 test rewrites |
| Places the tool could not decide | 0 |
| Source lines touched by the tool | data layer 13% (562 of 4,021), tests 27% (691 of 2,495) |
| Hand edits to converted code | 7 edits in 5 files (1 line of real logic; 6 in tests), all recorded in `tools/manual-fixes.mjs` |
| Converted tests, normal mode | 194 of 194 pass |
| Whole spike suite, normal mode | 205 pass, 6 skipped (they need isolation mode) |
| Whole spike suite, isolation mode | 211 of 211 pass |
| Main app tests (untouched) | 251 of 251 pass |

Breaking the converted code on purpose makes tests fail (14 failures for three broken rules), so the tests do exercise the converted code and the database.

## What had to be fixed, and why

- **Money type.** The browser database stored numbers loosely. PostgreSQL's exact decimal type fixes rounding and is the right type for money anyway.
- **SQL habits.** Case-insensitive search, date functions, and a few other SQLite-only forms are translated at runtime. A real conversion should fix the SQL itself.
- **Failure-injection tests** used a SQLite trigger trick to force a failure mid-save; PostgreSQL needs a different form. This affects tests only.
- **Sign-up** creates a new business's first branch before anyone is logged in. With database isolation on, that write must say which business it is for. This was the only production-code change needed.
- **Three tests** proved another business's data existed by reading it while logged in as a different business. The database now refuses that, as intended; they check as the owner instead.

## Database-enforced isolation

- 33 tables: 21 have a tenant column (direct rule), 5 are protected through their parent row (for example product units through their product), 6 account tables are deliberately left out because they are needed before anyone is logged in (they would sit behind a small trusted service in a real system), and 1 unused table (`sync_queue`) is unprotected.
- Queries that **forget the business filter** were tested directly: unfiltered reads, updates and deletes only ever touch the logged-in business; writing a row for another business is refused; with nobody logged in every business table is empty; a hostile browser cannot choose its business by writing to storage.
- Over HTTP, a deliberately unfiltered endpoint **leaked** another business's products without isolation and **leaked nothing** with it.
- Removing the rule from the products table made 7 of these tests fail, so they would notice a regression.
- **Cost:** a 400-product bulk import took about 3.5 to 4.2 seconds normally and 6.4 to 7.0 seconds with isolation on (roughly 1.8 times), on the embedded engine. Adding a tenant column to child tables instead of the parent lookup would reduce this. Measure again on real hardware.

## Concurrency

The data layer was written for one browser and keeps "who is logged in" in a global. On a server that would mix people up. Making it per-request (one file, `server/context.js`) and pairing "tell the database the business" with the statement fixed it: 120 interleaved requests from two businesses never saw each other's data.

## Hazards found (design work for the real build)

1. **A forgotten `await` fails silently.** Logging out now touches the database. A hand-written call that forgets to wait lets the next line run too early. Use a lint rule against un-awaited promises.
2. **Shared global state** (the session store, the tenant override) must be per-request. A connection pool must hold the business setting per transaction.
3. **Current branch and user are looked up from the database on almost every call.** Cache them per request.
4. **The cart is stored per user on the server.** Two simultaneous requests from the same user share a cart. A real checkout should send its items in one request and process them in one transaction.
5. **Stock checks happen in code before the write.** Concurrent sales can race. The database should enforce `stock >= 0` and take row locks.
6. **Links between tables and constraints were left out** of the spike so tables could be created in any order. They must be added back properly, along with real timestamps, indexes and migrations.
7. **Money should be whole minor units** (cents) with a currency code, not decimals. This touches every calculation and test; it was not done here.
8. **Pictures** (browser storage today) and **backup/restore** (a browser database file today) need new designs: cloud file storage and server backups.
9. **Session tokens** are stored as plain random strings; a server should store only a hash and use secure, HTTP-only cookies.

## The screens

51 screen files, 39 of which read the data layer: **137 data calls** in total. By size: 9 small, 28 medium, 2 large (the main app shell and the reports page). One screen was converted as a calibration (`screens/LowStockPage.jsx`): the markup is unchanged, it gained Loading, Error and Try-again states, and it has tests for all four states. The pattern is one small hook (`client/useAsync.js`).

Planning model (an assumption, not a measurement): small 0.25 day, medium 0.75 day, large 2 days, so about **27 developer-days** for all screens, including tests.

## Not tested

- A **network PostgreSQL server and connection pool** (the engine here is embedded). Behaviour under real concurrency and load, and network delay, are untested.
- **Migrating existing browser data** to the server.
- **Pictures, backups, email sending, payments, the marketplace** (none of this was in scope).
- **The other 38 screens** and any screen in a real browser.
- A **security review**. Database isolation is a strong layer, not a certificate.

## Revised view of Phase 1 (rough planning ranges for one experienced developer; less with more people or heavy AI assistance)

| Work | Rough size |
|---|---|
| Data layer conversion | Done by tool; review and finish: days |
| Real schema: constraints, links, timestamps, indexes, migrations | 2 to 3 weeks |
| Money to whole minor units with currencies | 2 to 3 weeks |
| API for all operations, validation, per-request context, connection pool | 3 to 4 weeks |
| Accounts on a server: sessions, real email sending | 2 weeks |
| Screens (about 27 developer-days) | 5 to 6 weeks |
| Pictures to cloud storage | 1 week |
| Server backups, tenant export, move existing browser data | 2 to 3 weeks |
| Hosting, automated builds, monitoring | 2 to 3 weeks |
| Security hardening and an independent test | 2 weeks plus external time |

That is roughly 5 to 7 months for one developer, or about 4 to 6 months for a small team, which supports the plan's existing 4 to 6 month estimate. The surprise is where the cost sits: the data layer, which looked like the hardest part, is the cheapest.

## Recommendation

Proceed with converting the existing code rather than rewriting it, keep the conversion tool and its recorded manual fixes so the work can be repeated, and decide the money model, ID format and hosting before Phase 1 starts.

## Re-running everything

```
cd spike
npm install
node tools/translate-schema.mjs ../src/db/schema.sql db/schema.pg.sql
node tools/generate-rls.mjs ../src/db/schema.sql db/schema.rls.sql
node tools/convert-async.mjs .. .  &&  node tools/manual-fixes.mjs
npx vitest run                      # normal mode
SPIKE_RLS=1 npx vitest run          # database-enforced isolation mode
node tools/screen-scan.mjs          # screen inventory
```
