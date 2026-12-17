# Decisions

Written down so they are not lost in a conversation. Each says what was decided, why, and what it means for the work.

---

## D1. Money is whole numbers of the smallest unit, with a currency code
*Decided 29 November 2026.*

**Rule.** An amount of money is a whole number of the currency's smallest unit (kobo, cents, whole yen), always kept together with its currency code. Decimals are used only at the edges: what a person types, and what is printed.

| Amount | Stored as |
|---|---|
| NGN 1,250.50 | 125050 and NGN |
| JPY 1,500 | 1500 and JPY (no smaller unit) |
| KWD 1.250 | 1250 and KWD (three decimal places) |

**Why.** Computers cannot store decimals such as 0.1 exactly (0.1 + 0.2 gives 0.30000000000000004). Whole numbers are exact. This is how banks and payment providers work, and the payment providers the marketplace will use (and the amounts they send back) are already in minor units.

**Details.**
- **Rounding:** when a calculation produces a fraction of a minor unit (a price times a quantity, a percentage, half of an odd amount) it is rounded once, half away from zero, and the result is whole again. Never round partway through and again at the end.
- **Percentages** (commission, tax) are held as basis points (1% = 100, 7.5% = 750) and calculated exactly.
- **Splitting an amount** between parties uses `allocate`, which guarantees the parts add up to exactly the whole.
- **Unit costs** (cost per piece, weighted-average cost) can legitimately be fractions of a minor unit, because an average of different purchase prices is not a whole number. They are kept as high-precision decimals in minor units (4 columns), and every line cost made from them is rounded once to a whole number.
- **Quantities** stay decimals (a half carton is 0.5).
- **Loyalty:** the points rate is points per major unit; the redemption value is minor units per point.
- **Typed amounts** are read as text with exact digits (`parseMoney`); too many decimal places is an error, never a silent rounding. **Spreadsheet files** use major units as text.
- **Currency** today belongs to the business (its settings): every amount it records is in that currency. A business cannot change to a currency with a different number of decimal places once it has recorded anything, because that would change what every stored amount means; changing between currencies with the same decimals is allowed and only relabels. **Not built yet:** storing the currency on each document (sale, purchase order, expense), which the multi-currency marketplace will need.
- **Currencies with three decimals** (KWD, BHD, OMR, JOD, TND) are supported. The currency list is to be extended to the full ISO 4217 list.

**Tools.** `src/db/money.js` (tested): `toMinor`, `toMajor`, `parseMoney`, `formatMinor`, `mulMinor`, `percentOf`, `allocate`, `sumMinor`, `roundHalfUp`.

**Size of the conversion (measured, `scripts/money-inventory.mjs`).** 31 money columns in 17 tables (the scan found 29; two more were found by hand: `sale_returns.money_back` and the loyalty redemption value), 20 hand-rolled rounding calls in 4 files, 51 money displays in 18 screens, 6 places that read a typed amount in 4 screens, and about 104 money values written into 15 test files. Existing data is converted once, inside one all-or-nothing step, with a recorded marker so it can never run twice.

**Status: done (module 26).** The data layer, every screen, spreadsheet import and export, and the one-time conversion of existing data are all converted. Every amount a person types goes through one money box that reads it exactly and refuses extra decimal places. The data layer refuses anything that is not a whole number, so a screen that forgot to convert fails loudly instead of being 100 times out. Proven by: tests run in dollars and in a three-decimal currency; a real database made by the previous release converted row by row; a test that fails if a money column is ever added without being added to the conversion; and a test that fails if a plain number box is used for money. Backups are now format 2; an older version of the app refuses them instead of misreading amounts, and this version still restores older backups (converted when the app next starts).

---

## D2. Record IDs are time-ordered random UUIDs
*Decided 29 November 2026.*

**What.** Every new record gets a standard version-7 UUID (RFC 9562): 128 bits made of the current time followed by randomness. No prefix.

**Why random.** Two devices adding records at the same moment can never produce the same ID, and an ID cannot be guessed to reach someone else's record. Counting numbers (1, 2, 3) clash and can be guessed.

**Why time-ordered.** IDs made later sort after IDs made earlier, which keeps a database index compact and fast at scale. Completely random IDs scatter across it. Within a millisecond a counter keeps the order, and a backwards clock cannot make IDs go backwards.

**Why no prefix.** The column already says what an ID is, and a prefix-free ID can use PostgreSQL's native UUID type, which is smaller and faster.

**Existing records** keep their old `prod_<uuid>`-style IDs. Both kinds work side by side in text columns. When the data is moved to the server, the old prefixes are stripped in the same one-time conversion.

Note: the app already used long random IDs. This change adds time-ordering and removes the prefix. `src/db/id.js`, tested.

---

## D3. Hosting is AWS
*Decided 29 November 2026. The region is still to be chosen.*

**What.** Amazon Web Services: a managed PostgreSQL database, file storage with a content delivery network for pictures, containers for the server, separate test and live environments, monitoring and alerts, and automatic backups. Infrastructure is described in code, so it can be rebuilt.

**Region.** Chosen once the launch countries are known: close to most customers, and in line with any rule that customer data must stay in a particular country (a lawyer must confirm those rules).

---

## Still open

1. **Launch countries.** Two or three, not all.
2. **Payment providers.** At least two: one global, one strong in Africa. Confirm which accept the company.
3. **Legal entity.** Which company, in which country, owns the platform.
4. **Name.** The working name is Marketplace Platform (one setting in `src/brand.js`). A trademark attorney must search the chosen name in the launch countries.
5. **Business model.** Commission percentage, monthly plans per module, advertising prices.
6. **Vendor rules.** How sellers are approved; prohibited categories, especially medicines.
7. **Languages at launch.**
8. **Team.** Who else works on this.
9. **Design references.** Three sites whose look you like.
10. **First new business type.** Hospitality or real estate.

---

## Proposed (not yet decided): addresses, identity and two-step login
*Raised 29 November 2026. To be confirmed.*

**P1. Addresses.** Every business gets a short unique name in its address (for example `myplatform.com/dangote-foods`), not the raw company name: lowercase, no spaces, reserved words blocked (admin, login, api, support), lookalikes of well-known names refused, old addresses kept and redirected after a rename. Paths first; the design must allow subdomains and a business's own domain later. Anything a vendor can type that others will see must be cleaned so it cannot run code, and uploaded files should be served from a separate domain.

**P2. Branches in the address are a convenience, never the security.** Who may see which branch is decided by the account on the server. Staff sign in at the business address and land in their own branch; the address can carry the branch so bookmarks open the right place; Owners and Admins switch branches. Branches get a stable code so renaming one does not break links. Staff sign in at a separate, unadvertised address from customers.

**P3. One identity, many memberships.** One account per person; a membership per business (role and branch). Customers are the same, with a membership holding their loyalty wallet or credit account at each business. (Today an email is unique across the whole system, which fits this.)

**P4. Super Admin.** A separate, unlisted address; two-step login mandatory; every action logged; viewing a business's data read-only until the person confirms their login again for changes; several platform staff accounts with narrower roles (support, finance) so one stolen password is not total control.

**P5. Two-step login (2FA).** Mandatory for the Super Admin, Owners and Admins; encouraged for everyone else. Authenticator-app codes or passkeys, plus backup codes. SMS alone is not enough (SIM swapping, unreliable delivery in many countries). Ask again before dangerous actions (resetting a password, changing payout bank details); alert on new devices; let people see and end their sessions.

**Timing.** All of this belongs to the online version. The browser-only app cannot enforce it, and has no real web addresses (it switches screens in memory), which must also change.
