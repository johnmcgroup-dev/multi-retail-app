// Unique IDs for new records.
//
// Random IDs (not counting numbers 1, 2, 3) matter for two reasons: two devices adding records at the same
// time must never end up with the same ID, and an ID cannot be guessed to reach someone else's record.
//
// These are UUID version 7 (RFC 9562): 128 bits made of the current time (the first 48 bits) followed by
// randomness. Because they start with the time, IDs created later sort after IDs created earlier, which keeps
// a database index compact and fast at scale (completely random IDs scatter across it). Within the same
// millisecond a counter keeps the order, and if the clock ever goes backwards IDs still keep increasing.
//
// The old `prefix` argument is accepted and ignored: the column an ID lives in already says what it is, and
// a prefix-free ID can use the database's native, smaller UUID type. Records created before this change keep
// their old "prod_<uuid>"-style IDs; both kinds work side by side.

let lastMs = 0;
let counter = 0;

export function newId() {
  let ms = Date.now();
  if (ms > lastMs) {
    counter = 0;
  } else {
    ms = lastMs; // same millisecond, or the clock went backwards: stay in order
    counter += 1;
    if (counter > 0xfff) { ms += 1; counter = 0; } // 4096 IDs in one millisecond: borrow the next one
  }
  lastMs = ms;

  const b = crypto.getRandomValues(new Uint8Array(16));
  b[0] = Math.floor(ms / 2 ** 40) & 0xff;
  b[1] = Math.floor(ms / 2 ** 32) & 0xff;
  b[2] = (ms >>> 24) & 0xff;
  b[3] = (ms >>> 16) & 0xff;
  b[4] = (ms >>> 8) & 0xff;
  b[5] = ms & 0xff;
  b[6] = 0x70 | (counter >> 8);   // version 7, then the top 4 bits of the counter
  b[7] = counter & 0xff;
  b[8] = 0x80 | (b[8] & 0x3f);    // the standard variant
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
