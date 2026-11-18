// Secure image uploads: raw binary body, type detected from magic bytes (not the client's claim),
// size-limited, stored under a random name.
// With SUPABASE_URL + SUPABASE_SECRET_KEY set, photos go to a public-read Supabase Storage bucket
// (uploaded server-side; the secret key never reaches the browser). Otherwise they are saved on
// local disk outside the frontend directory and served from /uploads.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { badRequest, HttpError } from '../lib/http.js';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function detectImageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

const useSupabase = () => Boolean(config.supabase.url && config.supabase.secretKey);
const storageHeaders = (extra = {}) => ({ apikey: config.supabase.secretKey, Authorization: `Bearer ${config.supabase.secretKey}`, ...extra });
const publicPrefix = () => `${config.supabase.url}/storage/v1/object/public/${config.supabase.bucket}/`;

let bucketReady = false;
/** Creates the public photo bucket on first use if it does not exist yet. */
async function ensureBucket() {
  if (bucketReady) return;
  const res = await fetch(`${config.supabase.url}/storage/v1/bucket`, {
    method: 'POST',
    headers: storageHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: config.supabase.bucket, name: config.supabase.bucket, public: true, file_size_limit: MAX_UPLOAD_BYTES, allowed_mime_types: Object.values(MIME) }),
    signal: AbortSignal.timeout(15_000),
  });
  // 200 = created; 400/409 "already exists" is fine too.
  if (!res.ok && ![400, 409].includes(res.status)) throw new Error(`Storage bucket check failed (${res.status})`);
  bucketReady = true;
}

export async function saveImage(propertyId, buffer) {
  if (!buffer.length) throw badRequest('The uploaded file is empty.');
  const ext = detectImageType(buffer);
  if (!ext) throw badRequest('Only JPEG, PNG and WebP images can be uploaded.');
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const key = `properties/${Number(propertyId)}/${name}`;

  if (useSupabase()) {
    try {
      await ensureBucket();
      const res = await fetch(`${config.supabase.url}/storage/v1/object/${config.supabase.bucket}/${key}`, {
        method: 'POST',
        headers: storageHeaders({ 'Content-Type': MIME[ext], 'Cache-Control': 'max-age=31536000', 'x-upsert': 'false' }),
        body: buffer,
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`Storage responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
    } catch (err) {
      console.error('[uploads] Supabase Storage upload failed:', err.message);
      throw new HttpError(502, 'The photo could not be stored. Please try again.', 'STORAGE_ERROR');
    }
    return publicPrefix() + key;
  }

  const dir = path.join(config.uploadDir, 'properties', String(Number(propertyId)));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), buffer, { mode: 0o644 });
  return `/${['uploads', key].join('/')}`;
}

export async function deleteImageFile(url) {
  if (useSupabase() && url.startsWith(publicPrefix())) {
    const key = url.slice(publicPrefix().length);
    await fetch(`${config.supabase.url}/storage/v1/object/${config.supabase.bucket}`, {
      method: 'DELETE',
      headers: storageHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: [key] }),
      signal: AbortSignal.timeout(15_000),
    }).catch((err) => console.error('[uploads] delete failed:', err.message));
    return;
  }
  if (!url.startsWith('/uploads/')) return; // library/demo images are not ours to delete
  const file = path.resolve(config.uploadDir, url.slice('/uploads/'.length));
  if (!file.startsWith(path.resolve(config.uploadDir) + path.sep)) return;
  fs.rm(file, { force: true }, () => {});
}
