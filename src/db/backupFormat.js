import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';

// The backup file: ONE file holding the whole database and every picture.
//
//   "STOCKBK1" (8 bytes) | header length (4 bytes) | header (JSON) | database | picture 1 | picture 2 ...
//
// The header lists every part with its length and a SHA-256 fingerprint, so a
// damaged, cut-off or edited file is detected before anything is restored.

// Format 2: money is stored in whole minor units. An older app version refuses format 2 rather than misread amounts;
// this version still restores format 1 (its data is converted when the app next starts).
export const BACKUP_FORMAT = 2;
const SUPPORTED_FORMATS = [1, 2];
const MAGIC = new TextEncoder().encode('STOCKBK1');
const fingerprint = (bytes) => bytesToHex(sha256(bytes));
const damaged = (why) => new Error(`This backup file is damaged (${why}). It was not restored.`);

export function encodeBackup({ createdAt, createdBy, dbBytes, images = [] }) {
  const pictureBytes = images.map((i) => new Uint8Array(i.data));
  const parts = [
    { kind: 'database', length: dbBytes.length, sha256: fingerprint(dbBytes) },
    ...images.map((i, n) => ({ kind: 'image', id: i.id, mime: i.mime, length: pictureBytes[n].length, sha256: fingerprint(pictureBytes[n]) })),
  ];
  const header = { format: BACKUP_FORMAT, app: 'wholesale-retail-inventory-pos', createdAt, createdBy, parts };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));

  const out = new Uint8Array(12 + headerBytes.length + parts.reduce((sum, p) => sum + p.length, 0));
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(8, headerBytes.length);
  out.set(headerBytes, 12);
  let offset = 12 + headerBytes.length;
  out.set(dbBytes, offset);
  offset += dbBytes.length;
  for (const bytes of pictureBytes) { out.set(bytes, offset); offset += bytes.length; }
  return out;
}

// Checks everything it can without touching the database: it is a backup of this app,
// not cut short, and every part matches its fingerprint.
export function decodeBackup(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12 || !MAGIC.every((b, i) => bytes[i] === b)) throw new Error('This is not a backup file from this app.');

  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8);
  if (headerLength === 0 || 12 + headerLength > bytes.length) throw damaged('its header is incomplete');
  let header;
  try { header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + headerLength))); } catch { throw damaged('its header is unreadable'); }

  if (header.format > BACKUP_FORMAT) throw new Error('This backup was made by a newer version of the app. Update the app first, then restore it.');
  if (!SUPPORTED_FORMATS.includes(header.format) || !Array.isArray(header.parts) || header.parts[0]?.kind !== 'database') throw new Error('This backup file is in a format this app does not recognise.');

  const total = header.parts.reduce((sum, p) => sum + p.length, 0);
  if (12 + headerLength + total !== bytes.length) throw damaged('it is incomplete or has extra data');

  let offset = 12 + headerLength;
  let dbBytes = null;
  const images = [];
  for (const part of header.parts) {
    const slice = bytes.slice(offset, offset + part.length); // a copy
    offset += part.length;
    if (fingerprint(slice) !== part.sha256) throw damaged(part.kind === 'database' ? 'the database does not match its fingerprint' : 'a picture does not match its fingerprint');
    if (part.kind === 'database') dbBytes = slice;
    else images.push({ id: part.id, mime: part.mime, data: slice.buffer });
  }
  return { header, dbBytes, images };
}
