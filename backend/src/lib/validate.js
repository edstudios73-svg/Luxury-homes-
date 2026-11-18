// Server-side input validation. Each helper returns a clean value or records an error.
import { badRequest } from './http.js';

export class Validator {
  constructor(input) {
    this.input = input || {};
    this.errors = {};
    this.out = {};
  }

  fail(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
    return this;
  }

  has(field) {
    const v = this.input[field];
    return v !== undefined && v !== null && v !== '';
  }

  string(field, { required = true, min = 0, max = 500, label = field, pattern, trim = true } = {}) {
    let v = this.input[field];
    if (v === undefined || v === null || v === '') {
      if (required) return this.fail(field, `${label} is required.`);
      this.out[field] = '';
      return this;
    }
    if (typeof v !== 'string') return this.fail(field, `${label} must be text.`);
    if (trim) v = v.trim();
    // Strip control characters except newlines and tabs.
    v = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    if (required && !v) return this.fail(field, `${label} is required.`);
    if (v.length < min) return this.fail(field, `${label} must be at least ${min} characters.`);
    if (v.length > max) return this.fail(field, `${label} must be at most ${max} characters.`);
    if (pattern && v && !pattern.test(v)) return this.fail(field, `${label} is not valid.`);
    this.out[field] = v;
    return this;
  }

  email(field = 'email', { required = true, label = 'Email' } = {}) {
    this.string(field, { required, max: 254, label, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/ });
    if (this.out[field]) this.out[field] = this.out[field].toLowerCase();
    return this;
  }

  phone(field = 'phone', { required = true, label = 'Phone number' } = {}) {
    this.string(field, { required, max: 20, label });
    const v = this.out[field];
    if (v) {
      const digits = v.replace(/[\s()-]/g, '');
      if (!/^\+?\d{9,15}$/.test(digits)) return this.fail(field, `${label} must contain 9 to 15 digits, optionally starting with +.`);
      this.out[field] = digits;
    }
    return this;
  }

  password(field = 'password', { label = 'Password' } = {}) {
    const v = this.input[field];
    if (typeof v !== 'string' || !v) return this.fail(field, `${label} is required.`);
    if (v.length < 10) return this.fail(field, `${label} must be at least 10 characters.`);
    if (v.length > 200) return this.fail(field, `${label} is too long.`);
    if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return this.fail(field, `${label} must include letters and numbers.`);
    this.out[field] = v;
    return this;
  }

  int(field, { required = true, min = -Infinity, max = Infinity, label = field } = {}) {
    const raw = this.input[field];
    if (raw === undefined || raw === null || raw === '') {
      if (required) return this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    const v = Number(raw);
    if (!Number.isInteger(v)) return this.fail(field, `${label} must be a whole number.`);
    if (v < min || v > max) return this.fail(field, `${label} must be between ${min} and ${max}.`);
    this.out[field] = v;
    return this;
  }

  /** Money entered in cedis (e.g. 1250.50) → integer pesewas. */
  money(field, { required = true, label = field, min = 0 } = {}) {
    const raw = this.input[field];
    if (raw === undefined || raw === null || raw === '') {
      if (required) return this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < min || v > 10_000_000) return this.fail(field, `${label} must be a valid amount in GHS.`);
    this.out[field] = Math.round(v * 100);
    return this;
  }

  number(field, { required = false, min = -Infinity, max = Infinity, label = field } = {}) {
    const raw = this.input[field];
    if (raw === undefined || raw === null || raw === '') {
      if (required) return this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < min || v > max) return this.fail(field, `${label} is not valid.`);
    this.out[field] = v;
    return this;
  }

  date(field, { required = true, label = field } = {}) {
    const v = this.input[field];
    if (!v) {
      if (required) return this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    if (!isIsoDate(v)) return this.fail(field, `${label} must be a valid date (YYYY-MM-DD).`);
    this.out[field] = v;
    return this;
  }

  oneOf(field, values, { required = true, label = field } = {}) {
    const v = this.input[field];
    if (v === undefined || v === null || v === '') {
      if (required) return this.fail(field, `${label} is required.`);
      this.out[field] = null;
      return this;
    }
    if (!values.includes(v)) return this.fail(field, `${label} is not a valid option.`);
    this.out[field] = v;
    return this;
  }

  bool(field) {
    const v = this.input[field];
    this.out[field] = v === true || v === 1 || v === '1' || v === 'true';
    return this;
  }

  time(field, { required = true, label = field } = {}) {
    this.string(field, { required, max: 5, label, pattern: /^([01]\d|2[0-3]):[0-5]\d$/ });
    return this;
  }

  /** Throws a 400 with all field errors if anything failed. */
  done() {
    if (Object.keys(this.errors).length) {
      throw badRequest('Please correct the highlighted fields.', this.errors);
    }
    return this.out;
  }
}

export function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function pageParams(query, { defaultSize = 12, maxSize = 50 } = {}) {
  const page = Math.max(1, Number.parseInt(query.get('page') || '1', 10) || 1);
  const size = Math.min(maxSize, Math.max(1, Number.parseInt(query.get('pageSize') || String(defaultSize), 10) || defaultSize));
  return { page, size, offset: (page - 1) * size };
}
