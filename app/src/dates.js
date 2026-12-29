// Dates that may be partial: "1998", "1998-04", "1998-04-12", with an optional "c. " for "about".
// Older trees typed free text ("c. 1920", "1966"); those still read correctly.

import { esc } from './tree.js';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

/** → { y, m, d, approx } with missing parts null. */
export function isApprox(s) {
  return !!parseAny(s).approx;
}
export function parseDate(s) {
  const str = String(s || '').trim();
  const approx = /^(c\.?|ca\.?|about|abt\.?|~)\s*/i.test(str);
  const rest = str.replace(/^(c\.?|ca\.?|about|abt\.?|~)\s*/i, '');
  let m = rest.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/);
  if (m) return { y: +m[1], m: m[2] ? +m[2] : null, d: m[3] ? +m[3] : null, approx };
  // "12 Apr 1998", "April 1998"
  m = rest.match(/^(?:(\d{1,2})\s+)?([A-Za-z]{3,})\.?\s+(\d{4})$/);
  if (m) {
    const mi = SHORT.findIndex((x) => m[2].slice(0, 3).toLowerCase() === x.toLowerCase());
    if (mi >= 0) return { y: +m[3], m: mi + 1, d: m[1] ? +m[1] : null, approx };
  }
  const y = rest.match(/(\d{4})/);
  return { y: y ? +y[1] : null, m: null, d: null, approx };
}

export function toStored({ y, m, d, approx }) {
  if (!y && !m) return '';
  const pad = (n) => String(n).padStart(2, '0');
  let s = y ? String(y) : '';
  if (y && m) s += `-${pad(m)}`;
  if (y && m && d) s += `-${pad(d)}`;
  // a day and month without a year is still worth keeping for birthdays
  if (!y && m) s = `--${pad(m)}${d ? `-${pad(d)}` : ''}`;
  return (approx && y ? 'c. ' : '') + s;
}

/** Reads the "--MM-DD" form (birthday known, year not). */
function parseAny(s) {
  const m = String(s || '').match(/^--(\d{2})(?:-(\d{2}))?$/);
  if (m) return { y: null, m: +m[1], d: m[2] ? +m[2] : null, approx: false };
  return parseDate(s);
}

/** "12 April 1998", "April 1998", "c. 1920", "12 April" */
export function formatDate(s, { short = false } = {}) {
  const { y, m, d, approx } = parseAny(s);
  const names = short ? SHORT : MONTHS;
  const parts = [d, m ? names[m - 1] : null, y].filter(Boolean);
  return parts.length ? (approx ? 'c. ' : '') + parts.join(' ') : '';
}

export function ageOn(s, today = new Date()) {
  const { y, m, d } = parseAny(s);
  if (!y) return null;
  let age = today.getFullYear() - y;
  if (m && (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && d && today.getDate() < d))) age--;
  return age;
}

/** Days until the next occurrence of this day and month (0 = today), or null without both. */
export function daysUntil(s, today = new Date()) {
  const { m, d } = parseAny(s);
  if (!m || !d) return null;
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let next = new Date(today.getFullYear(), m - 1, d);
  if (next < t0) next = new Date(today.getFullYear() + 1, m - 1, d);
  return { days: Math.round((next - t0) / 86400000), year: next.getFullYear() };
}

/** Day / month / year inputs. Reads back with readDate(container, name). */
export function dateInputs(name, value, label, { idPrefix = 'd', approxOption = true } = {}) {
  const { y, m, d, approx } = parseAny(value);
  const id = `${idPrefix}-${name}`;
  return `<fieldset class="fld date-fld" data-date="${esc(name)}">
    <legend>${label}</legend>
    <div class="date-row">
      <input id="${id}-d" class="dd" inputmode="numeric" maxlength="2" placeholder="Day" aria-label="${esc(label)} day" value="${d ?? ''}">
      <select id="${id}-m" class="mm" aria-label="${esc(label)} month"><option value="">Month</option>${MONTHS.map((n, i) => `<option value="${i + 1}"${m === i + 1 ? ' selected' : ''}>${n}</option>`).join('')}</select>
      <input id="${id}-y" class="yy" inputmode="numeric" maxlength="4" placeholder="Year" aria-label="${esc(label)} year" value="${y ?? ''}">
    </div>
    ${approxOption ? `<label class="approx"><input type="checkbox" class="ap"${approx ? ' checked' : ''}> about (not exact)</label>` : ''}
  </fieldset>`;
}

export function readDate(root, name) {
  const f = root.querySelector(`[data-date="${name}"]`);
  if (!f) return '';
  const num = (sel, lo, hi) => {
    const v = parseInt(f.querySelector(sel)?.value, 10);
    return Number.isFinite(v) && v >= lo && v <= hi ? v : null;
  };
  const m = num('.mm', 1, 12);
  let d = num('.dd', 1, 31);
  const y = num('.yy', 1000, 2999);
  if (d && m) {
    const max = new Date(y || 2000, m, 0).getDate(); // 2000 is a leap year, so 29 Feb is allowed without a year
    if (d > max) d = max;
  }
  return toStored({ y, m, d: m ? d : null, approx: !!f.querySelector('.ap')?.checked });
}

/** "12 Apr": the day and month only, for birthday lists. */
export function dayMonth(s) {
  const { m, d } = parseAny(s);
  return m && d ? `${d} ${SHORT[m - 1]}` : '';
}
