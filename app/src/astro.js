// Astrology helpers: Western sun sign, and the Tamil (sidereal) rasi, nakshatra and month.
//
// Moon and sun positions use a short version of Meeus' series (accurate to roughly 0.3°), with
// the Lahiri ayanamsa. A nakshatra spans 13.3°, so results are right except within a few hours
// of a star changing; the app always says to check a panchangam for those.

import { parseDate } from './dates.js';

export const NAKSHATRAS = [
  ['Ashwini', 'அசுவினி'], ['Bharani', 'பரணி'], ['Karthigai', 'கார்த்திகை'], ['Rohini', 'ரோகிணி'],
  ['Mirugaseerisham', 'மிருகசீரிடம்'], ['Thiruvathirai', 'திருவாதிரை'], ['Punarpoosam', 'புனர்பூசம்'],
  ['Poosam', 'பூசம்'], ['Ayilyam', 'ஆயில்யம்'], ['Magam', 'மகம்'], ['Pooram', 'பூரம்'], ['Uthiram', 'உத்திரம்'],
  ['Hastham', 'அஸ்தம்'], ['Chithirai', 'சித்திரை'], ['Swathi', 'சுவாதி'], ['Visakam', 'விசாகம்'],
  ['Anusham', 'அனுஷம்'], ['Kettai', 'கேட்டை'], ['Moolam', 'மூலம்'], ['Pooradam', 'பூராடம்'],
  ['Uthiradam', 'உத்திராடம்'], ['Thiruvonam', 'திருவோணம்'], ['Avittam', 'அவிட்டம்'], ['Sadhayam', 'சதயம்'],
  ['Poorattathi', 'பூரட்டாதி'], ['Uthirattathi', 'உத்திரட்டாதி'], ['Revathi', 'ரேவதி'],
];
// U+FE0E asks for the plain text glyph rather than a coloured emoji
const SYM = ['♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓'].map((s) => s + '\uFE0E');
export const RASIS = [
  ['Mesham', 'மேஷம்'], ['Rishabam', 'ரிஷபம்'], ['Mithunam', 'மிதுனம்'], ['Kadagam', 'கடகம்'],
  ['Simmam', 'சிம்மம்'], ['Kanni', 'கன்னி'], ['Thulam', 'துலாம்'], ['Viruchigam', 'விருச்சிகம்'],
  ['Dhanusu', 'தனுசு'], ['Magaram', 'மகரம்'], ['Kumbam', 'கும்பம்'], ['Meenam', 'மீனம்'],
].map(([l, t], i) => [l, t, SYM[i]]);
export const TAMIL_MONTHS = [
  ['Chithirai', 'சித்திரை'], ['Vaikasi', 'வைகாசி'], ['Aani', 'ஆனி'], ['Aadi', 'ஆடி'], ['Avani', 'ஆவணி'],
  ['Purattasi', 'புரட்டாசி'], ['Aippasi', 'ஐப்பசி'], ['Karthigai', 'கார்த்திகை'], ['Margazhi', 'மார்கழி'],
  ['Thai', 'தை'], ['Maasi', 'மாசி'], ['Panguni', 'பங்குனி'],
];
// Western signs: [name, symbol index, start month, start day]
const WESTERN = [
  ['Capricorn', 9, 12, 22], ['Aquarius', 10, 1, 20], ['Pisces', 11, 2, 19], ['Aries', 0, 3, 21],
  ['Taurus', 1, 4, 20], ['Gemini', 2, 5, 21], ['Cancer', 3, 6, 21], ['Leo', 4, 7, 23],
  ['Virgo', 5, 8, 23], ['Libra', 6, 9, 23], ['Scorpio', 7, 10, 23], ['Sagittarius', 8, 11, 22],
];

/** Western sun sign from a birthday, e.g. { name: 'Leo', symbol: '♌' }. Needs day and month. */
export function westernSign(born) {
  const { m, d } = parseDate(String(born || '').replace(/^--/, '2000-'));
  if (!m || !d) return null;
  const v = m * 100 + d;
  let best = WESTERN[0]; // Capricorn wraps the year end
  for (const w of WESTERN.slice(1)) if (v >= w[2] * 100 + w[3]) best = w;
  if (v >= 1222) best = WESTERN[0];
  return { name: best[0], symbol: SYM[best[1]] };
}

/* ---------------- positions ---------------- */

const rad = Math.PI / 180;
const norm = (x) => ((x % 360) + 360) % 360;
const daysJ2000 = (date) => date.getTime() / 86400000 + 2440587.5 - 2451545.0;

function ayanamsa(date) {
  // Lahiri: 23°51′ at 2000, growing about 50.29″ a year
  return 23.853 + (daysJ2000(date) / 365.25) * 0.013969;
}

export function sunLongitude(date) {
  const d = daysJ2000(date);
  const M = norm(357.5291092 + 0.98560028 * d) * rad;
  const L0 = 280.46646 + 0.98564736 * d;
  return norm(L0 + 1.914602 * Math.sin(M) + 0.019993 * Math.sin(2 * M));
}

export function moonLongitude(date) {
  const d = daysJ2000(date);
  const L = 218.3164477 + 13.17639648 * d;
  const D = norm(297.8501921 + 12.19074912 * d) * rad;
  const M = norm(357.5291092 + 0.98560028 * d) * rad;
  const Mp = norm(134.9633964 + 13.06499295 * d) * rad;
  const F = norm(93.272095 + 13.22935024 * d) * rad;
  const s = Math.sin;
  return norm(
    L +
      6.289 * s(Mp) + 1.274 * s(2 * D - Mp) + 0.658 * s(2 * D) + 0.214 * s(2 * Mp) - 0.186 * s(M) -
      0.114 * s(2 * F) + 0.059 * s(2 * D - 2 * Mp) + 0.057 * s(2 * D - M - Mp) + 0.053 * s(2 * D + Mp) +
      0.046 * s(2 * D - M) + 0.041 * s(Mp - M) - 0.035 * s(D) - 0.031 * s(Mp + M) - 0.015 * s(2 * F - 2 * D) +
      0.011 * s(Mp - 4 * D),
  );
}

const sidereal = (lon, date) => norm(lon - ayanamsa(date));
export const nakshatraAt = (date) => Math.floor(sidereal(moonLongitude(date), date) / (360 / 27));
/** Pada (quarter, 1–4) of the star the moon is in. */
export const padaAt = (date) => (Math.floor(sidereal(moonLongitude(date), date) / (360 / 108)) % 4) + 1;

/** The rasi a star's pada falls in. 9 padas make one rasi. */
export const rasiOfPada = (star, pada) => Math.floor((+star * 4 + (+pada - 1)) / 9);
/** The rasis a star touches: one, or two for a split star (e.g. Karthigai: Mesham and Rishabam). */
export function rasisOfStar(star) {
  const a = rasiOfPada(star, 1);
  const b = rasiOfPada(star, 4);
  return a === b ? [a] : [a, b];
}
/** For a split star, the padas in each rasi: e.g. Karthigai → [[1], [2, 3, 4]]. */
export function padasByRasi(star) {
  const out = new Map();
  for (let k = 1; k <= 4; k++) {
    const r = rasiOfPada(star, k);
    out.set(r, [...(out.get(r) || []), k]);
  }
  return out;
}

export const rasiAt = (date) => Math.floor(sidereal(moonLongitude(date), date) / 30);
export const tamilMonthAt = (date) => Math.floor(sidereal(sunLongitude(date), date) / 30);

/**
 * Works out star and rasi from a birthday (and time, if known). Without a birth place the time
 * is taken as Indian time (IST), as is usual for Tamil horoscopes.
 */
export function fromBirth(born, birthTime) {
  const { y, m, d } = parseDate(born);
  if (!y || !m || !d) return null;
  const [hh, mm] = /^\d{1,2}:\d{2}$/.test(birthTime || '') ? birthTime.split(':').map(Number) : [12, 0];
  const at = new Date(Date.UTC(y, m - 1, d, hh, mm) - 5.5 * 3600e3);
  // if the star changes within ±12 h (no time given) or ±1 h (time given), say it's uncertain
  const span = birthTime ? 1 : 12;
  const before = new Date(at - span * 3600e3);
  const after = new Date(+at + span * 3600e3);
  const star = nakshatraAt(at);
  const rasi = rasiAt(at);
  // near a change, the other value is the one on the far side of it (a cusp birth)
  const otherStar = [nakshatraAt(before), nakshatraAt(after)].find((x) => x !== star);
  const otherRasi = [rasiAt(before), rasiAt(after)].find((x) => x !== rasi);
  return {
    nakshatra: star,
    pada: padaAt(at),
    rasi,
    tamilMonth: tamilMonthAt(at),
    sure: otherStar === undefined,
    nakshatra2: otherStar,
    rasi2: otherRasi,
  };
}

/** Tamil month of a birthday (solar, so no time is needed except on the change-over day). */
export function birthTamilMonth(born) {
  const { y, m, d } = parseDate(born);
  if (!y || !m || !d) return null;
  return tamilMonthAt(new Date(Date.UTC(y, m - 1, d, 6, 30)));
}

/**
 * The next star birthday (janma nakshatra day): the day in the person's Tamil birth month when
 * their star is in force at sunrise. Uses 6 am on this computer's clock as sunrise.
 * Returns { date, days } or null.
 */
export function nextStarBirthday(nakshatra, tamilMonth, today = new Date()) {
  if (nakshatra == null || tamilMonth == null || nakshatra === '' || tamilMonth === '') return null;
  const star = +nakshatra;
  const month = +tamilMonth;
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const gap = (x) => Math.min((nakshatraAt(x) - star + 27) % 27, (star - nakshatraAt(x) + 27) % 27);
  let run = [];
  // start a month back so a birth month already under way is seen whole
  for (let i = -32; i < 420; i++) {
    const day = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + i, 6, 0);
    if (tamilMonthAt(day) === month) {
      run.push(day);
      continue;
    }
    if (!run.length) continue;
    // the month is over: the day the star holds at sunrise, else the closest (earliest on a tie)
    const pick = run.reduce((best, x) => (gap(x) < gap(best) ? x : best), run[0]);
    const date = new Date(pick.getFullYear(), pick.getMonth(), pick.getDate());
    if (date >= t0) return { date, days: Math.round((date - t0) / 86400000), sure: gap(pick) === 0 };
    run = [];
  }
  return null;
}

/* ---------------- thithi (lunar day) and Amavasai ---------------- */
// A thithi is each 12° the moon gains on the sun: 30 in a lunar month. 0–14 waxing (valarpirai),
// 15–29 waning (theipirai); 14 is Pournami (full moon), 29 Amavasai (new moon). As with stars,
// the day is the one whose sunrise (6 am on this computer's clock) falls in it.

export const TITHIS = [
  ['Prathamai', 'பிரதமை'], ['Dwitiyai', 'துவிதியை'], ['Thiruthiyai', 'திருதியை'], ['Chathurthi', 'சதுர்த்தி'],
  ['Panchami', 'பஞ்சமி'], ['Sashti', 'சஷ்டி'], ['Sapthami', 'சப்தமி'], ['Ashtami', 'அஷ்டமி'], ['Navami', 'நவமி'],
  ['Dasami', 'தசமி'], ['Ekadasi', 'ஏகாதசி'], ['Dwadasi', 'துவாதசி'], ['Thrayodasi', 'திரயோதசி'],
  ['Chathurdasi', 'சதுர்த்தசி'],
];
export const PAKSHA = [['Valarpirai', 'வளர்பிறை'], ['Theipirai', 'தேய்பிறை']];

/** 0–29. The sun–moon gap is the same in sidereal and tropical terms (the ayanamsa cancels). */
export const tithiAt = (date) => Math.floor(norm(moonLongitude(date) - sunLongitude(date)) / 12);

/** "Theipirai Dasami", "Pournami", "Amavasai" (and Tamil). */
export function tithiName(t) {
  if (t === 14) return ['Pournami', 'பௌர்ணமி'];
  if (t === 29) return ['Amavasai', 'அமாவாசை'];
  const p = PAKSHA[t < 15 ? 0 : 1];
  const n = TITHIS[t % 15];
  return [`${p[0]} ${n[0]}`, `${p[1]} ${n[1]}`];
}

const sunrise = (y, m, d) => new Date(y, m, d, 6, 0);
/** Is the thithi the same two hours either side of sunrise? If not, a panchangam should settle it. */
const steadyAt = (at) => tithiAt(new Date(at - 2 * 3600e3)) === tithiAt(new Date(+at + 2 * 3600e3));

/**
 * The days in which thithi `t` holds at sunrise, from `from` for `days` days. When the thithi
 * begins and ends between two sunrises (it never holds at one), the day it begins on counts.
 * Returns [{ date, month (Tamil), sure }].
 */
export function tithiDays(t, from = new Date(), days = 90) {
  const out = [];
  const y = from.getFullYear();
  const m = from.getMonth();
  const d0 = from.getDate();
  let prev = tithiAt(sunrise(y, m, d0 - 1));
  for (let i = 0; i <= days; i++) {
    const at = sunrise(y, m, d0 + i);
    const cur = tithiAt(at);
    const skipped = cur === (t + 1) % 30 && prev === (t + 29) % 30; // came and went overnight
    const hit = cur === t || skipped;
    if (hit) {
      const date = skipped ? sunrise(y, m, d0 + i - 1) : at;
      if (i > 0 || !skipped) out.push({ date: new Date(date.getFullYear(), date.getMonth(), date.getDate()), month: tamilMonthAt(date), sure: !skipped && steadyAt(at) });
    }
    prev = cur;
  }
  return out;
}

/** Amavasai days ahead: [{ date, month, sure, special: 'Thai' | 'Aadi' | 'Mahalaya' | null }]. */
export function amavasaiDays(from = new Date(), days = 90) {
  const SPECIAL = { 9: 'Thai', 3: 'Aadi', 5: 'Mahalaya' };
  // two sunrises can both fall in a long Amavasai: the first one counts
  return tithiDays(29, from, days)
    .filter((x, i, a) => !i || x.date - a[i - 1].date > 2 * 86400000)
    .map((x) => ({ ...x, special: SPECIAL[x.month] || null }));
}

/**
 * The thithi someone passed away on, and the Tamil month: what a yearly remembrance (thithi /
 * sraddham) follows. Needs the full date. Without a time of day, sunrise is assumed, in
 * Indian time as for births, and it is marked unsure if the thithi changed that day.
 */
export function deathTithi(died) {
  const { y, m, d } = parseDate(died);
  if (!y || !m || !d) return null;
  const at = new Date(Date.UTC(y, m - 1, d, 6, 0) - 5.5 * 3600e3);
  const t = tithiAt(at);
  const end = new Date(+at + 20 * 3600e3);
  return { tithi: t, month: tamilMonthAt(at), sure: tithiAt(end) === t };
}

/** The next yearly remembrance day: that thithi within that Tamil month. { date, days, sure } */
export function nextTithiDay(tithi, month, today = new Date()) {
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const hit = tithiDays(tithi, t0, 400).find((x) => x.month === month);
  return hit ? { date: hit.date, days: Math.round((hit.date - t0) / 86400000), sure: hit.sure } : null;
}
