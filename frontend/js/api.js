// API integration layer. All server communication goes through here.
// No secrets live in frontend code: authentication uses an HttpOnly session cookie,
// and payments are initialised and verified by the server.

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || 'Something went wrong. Please try again.');
    this.status = status;
    this.code = body?.error?.code || 'ERROR';
    this.details = body?.error?.details || null;
  }
}

// A stable id for this browser/device, so the server can tell the owner's primary device apart.
export function deviceId() {
  try {
    let d = localStorage.getItem('aurelia_device');
    if (!d) { d = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); localStorage.setItem('aurelia_device', d); }
    return d;
  } catch { return ''; }
}

async function request(method, path, body, { raw = false, headers = {} } = {}) {
  const init = {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'X-Requested-With': 'fetch', 'X-Device': deviceId(), ...headers },
  };
  if (body !== undefined) {
    if (raw) init.body = body;
    else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  let res;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, { error: { code: 'NETWORK', message: 'You appear to be offline. Check your connection and try again.' } });
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  put: (path, body = {}) => request('PUT', path, body),
  delete: (path) => request('DELETE', path),
  upload: (path, file) => request('POST', path, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } }),
};

/** Builds a query string, skipping empty values. */
export function toQuery(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    q.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}
