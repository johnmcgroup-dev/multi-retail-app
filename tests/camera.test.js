import { describe, it, expect } from 'vitest';
import bwipjs from 'bwip-js';
import { PNG } from 'pngjs';
import { MultiFormatReader, BinaryBitmap, HybridBinarizer, RGBLuminanceSource, DecodeHintType, BarcodeFormat } from '@zxing/library';
import { createScanDebouncer, SCAN_FORMATS } from '../src/db/scanner';

describe('a camera sees the same code many times a second', () => {
  it('counts a code once while it stays in view, again after it leaves, and a different code at once', () => {
    const d = createScanDebouncer(900);
    expect(d.accept('A', 0)).toBe(true);
    expect(d.accept('A', 100)).toBe(false);   // still in view
    expect(d.accept('A', 800)).toBe(false);
    expect(d.accept('A', 1500)).toBe(false);  // seen again within the gap: same hold
    expect(d.accept('A', 2600)).toBe(true);   // gone for over 0.9s, then back: another item
    expect(d.accept('B', 2650)).toBe(true);   // a different code is accepted immediately
    expect(d.accept('A', 2700)).toBe(true);
  });
});

// Real barcode images are generated and read back with the SAME library and the
// SAME list of formats the phone-camera scanner uses (only the camera is missing).
function decode(pngBuffer) {
  const { width, height, data } = PNG.sync.read(pngBuffer);
  const lum = new Uint8ClampedArray(width * height);
  for (let i = 0; i < width * height; i++) lum[i] = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, SCAN_FORMATS.map((n) => BarcodeFormat[n]));
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, width, height)))).getText();
}
const png = (bcid, text, extra = {}) =>
  bwipjs.toBuffer({ bcid, text, scale: 4, paddingwidth: 12, paddingheight: 12, backgroundcolor: 'FFFFFF', ...extra });

describe('decoding real barcodes and QR codes the way the camera scanner does', () => {
  const cases = [
    ['ean13', '4006381333931', 'EAN-13 (most retail products)'],
    ['ean8', '96385074', 'EAN-8'],
    ['upca', '036000291452', 'UPC-A'],
    ['code128', 'RICE-50', 'Code 128 (labels with letters)'],
    ['code39', 'HAM001', 'Code 39'],
    ['qrcode', 'QR:HAM-001', 'QR code'],
    ['datamatrix', 'DM-12345', 'Data Matrix'],
  ];
  for (const [bcid, text, label] of cases) {
    it(`reads ${label}`, async () => {
      const text2 = decode(await png(bcid, text, bcid === 'qrcode' ? { scale: 6 } : {}));
      expect(text2).toBe(text);
    });
  }
});
