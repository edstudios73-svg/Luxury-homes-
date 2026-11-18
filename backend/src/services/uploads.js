// Secure image uploads: raw binary body, type detected from magic bytes (not the client's claim),
// size-limited, stored under a random name outside the frontend directory.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { badRequest } from '../lib/http.js';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

function detectImageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

export function saveImage(propertyId, buffer) {
  if (!buffer.length) throw badRequest('The uploaded file is empty.');
  const ext = detectImageType(buffer);
  if (!ext) throw badRequest('Only JPEG, PNG and WebP images can be uploaded.');
  const dir = path.join(config.uploadDir, 'properties', String(Number(propertyId)));
  fs.mkdirSync(dir, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buffer, { mode: 0o644 });
  return `/uploads/properties/${Number(propertyId)}/${name}`;
}

export function deleteImageFile(url) {
  if (!url.startsWith('/uploads/')) return; // library/demo images are not ours to delete
  const file = path.resolve(config.uploadDir, url.slice('/uploads/'.length));
  if (!file.startsWith(path.resolve(config.uploadDir) + path.sep)) return;
  fs.rm(file, { force: true }, () => {});
}
