// GENERATED from src/db/scanner.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
// Telling a barcode/QR scanner apart from a person typing.
//
// A scanner is a keyboard that types the whole code in a few milliseconds,
// usually ending with Enter. A person cannot type that fast. So when a code
// arrives as a rapid burst (or in one go) and matches a product EXACTLY, the
// app can add it without anyone pressing a button - while ordinary typing, even
// of a full barcode, still needs Enter or a click, so a half-typed code can
// never grab the wrong product.

export const SCAN = {
  MAX_GAP_MS: 80,   // characters arriving closer together than this look like a scanner
  MIN_LENGTH: 4,    // anything shorter is never treated as a scan
  IDLE_MS: 150,     // quiet time after the last character that means "the code is complete"
};

// Keeps the arrival time of each character of the CURRENT code.
export function nextStamps(stamps, prevValue, nextValue, now) {
  if (!nextValue) return [];
  if (nextValue.length <= prevValue.length) return [now];              // deleting/replacing: start over
  const last = stamps[stamps.length - 1];
  if (last !== undefined && now - last > SCAN.MAX_GAP_MS * 6) return [now]; // a long pause: start over
  return [...stamps, now];
}

export function looksLikeScan(value, stamps) {
  if (String(value).trim().length < SCAN.MIN_LENGTH) return false;
  if (stamps.length === 1) return true;              // the whole code arrived in a single step
  if (stamps.length < value.length) return false;    // part of it was typed by hand earlier
  for (let i = 1; i < stamps.length; i++) {
    if (stamps[i] - stamps[i - 1] > SCAN.MAX_GAP_MS) return false;
  }
  return true;
}

// --- Phone / webcam scanning ---

// A camera looks at the code many times a second. Without this, holding one item
// in front of it would add it dozens of times. A code counts once while it stays
// in view; it counts again only after it has left the picture for `gapMs` (move
// the item away and bring the next one) - or immediately if it is a different code.
export function createScanDebouncer(gapMs = 900) {
  let lastCode = null;
  let lastSeenAt = 0;
  return {
    accept(code, now = Date.now()) {
      const stillInView = code === lastCode && now - lastSeenAt < gapMs;
      lastCode = code;
      lastSeenAt = now;
      return !stillInView;
    },
  };
}

// The barcode types the camera looks for (names from the ZXing library).
export const SCAN_FORMATS = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'ITF', 'QR_CODE', 'DATA_MATRIX'];
