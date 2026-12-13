/** Small shared helpers: errors the caller can fix, argument checks, ids and dates. */

/** A mistake the caller can fix. Shown to the model as an isError tool result. */
export class ToolError extends Error {}

export const nowIso = () => new Date().toISOString();

/** Text safe to print on a terminal: control characters (escape codes, carriage returns) and direction overrides removed; new lines and tabs stay. */
export const printable = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

export function slugify(s, max = 32) {
  const out = String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return out;
}

/** "my-cool_repo" -> "My Cool Repo" */
export function titleCase(s) {
  return String(s || '')
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function clip(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

// ---------------------------------------------------------------------------
// argument readers: every tool reads its arguments through these
// ---------------------------------------------------------------------------
const empty = (v) => v === undefined || v === null || v === '';

export function str(a, k, { required = false, max = 20000 } = {}) {
  const v = a[k];
  if (empty(v)) {
    if (required) throw new ToolError(`"${k}" is required`);
    return undefined;
  }
  if (typeof v !== 'string') throw new ToolError(`"${k}" must be text`);
  const t = v.trim();
  if (!t && required) throw new ToolError(`"${k}" is required`);
  if (t.length > max) throw new ToolError(`"${k}" is too long (at most ${max} characters)`);
  return t;
}

export function num(a, k, { required = false, min = -Infinity, max = Infinity } = {}) {
  const v = a[k];
  if (empty(v)) {
    if (required) throw new ToolError(`"${k}" is required`);
    return undefined;
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw new ToolError(`"${k}" must be a number`);
  if (n < min || n > max) throw new ToolError(`"${k}" must be between ${min} and ${max}`);
  return n;
}

export function int(a, k, opts = {}) {
  const n = num(a, k, opts);
  if (n !== undefined && !Number.isInteger(n)) throw new ToolError(`"${k}" must be a whole number`);
  return n;
}

export function bool(a, k) {
  const v = a[k];
  if (empty(v)) return undefined;
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new ToolError(`"${k}" must be true or false`);
}

export function oneOf(a, k, allowed, { required = false } = {}) {
  const v = str(a, k, { required })?.toLowerCase();
  if (v !== undefined && !allowed.includes(v)) throw new ToolError(`"${k}" must be one of: ${allowed.join(', ')}`);
  return v;
}

export function strList(a, k, { max = 20, maxLen = 500 } = {}) {
  const v = a[k];
  if (empty(v)) return undefined;
  if (!Array.isArray(v)) throw new ToolError(`"${k}" must be a list of texts`);
  if (v.length > max) throw new ToolError(`"${k}" takes at most ${max} items`);
  return v.map((x, i) => {
    if (typeof x !== 'string') throw new ToolError(`"${k}[${i}]" must be text`);
    return clip(x, maxLen);
  }).filter(Boolean);
}

/** A date (YYYY-MM-DD) or an ISO date-time. Returns the text as given (dates stay dates). */
export function dateArg(a, k) {
  const v = str(a, k, { max: 40 });
  if (!v) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ToolError(`"${k}" must be a date (YYYY-MM-DD) or an ISO date-time`);
  return d.toISOString();
}

/** Comparable time for a date or date-time text (dates count from their start, in UTC). */
export function timeOf(v) {
  if (!v) return NaN;
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T00:00:00Z' : v).getTime();
}

export function todayIn(tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function systemTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Compare two texts loosely: same words, case and punctuation aside. */
export const looseKey = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Strip characters that look like secrets before they are stored (best effort, never relied on). */
export function looksSecret(s) {
  return /(sk-[a-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(String(s || ''));
}
