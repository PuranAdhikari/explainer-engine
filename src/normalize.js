// Text cleaner applied before narration is sent to ElevenLabs (Eleven v4).
// Eleven v4 reads Latin digits as Nepali numbers, so tech names and years are
// rewritten into English words. Captions keep the original text.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DICT = join(process.env.REELS_ROOT || join(here, '..'), 'brand', 'pronunciation.json');

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

export function numberToWords(n) {
  if (!Number.isInteger(n) || n < 0 || n > 99) throw new RangeError(`numberToWords supports 0-99, got ${n}`);
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const o = n % 10;
  return o === 0 ? t : `${t}-${ONES[o]}`;
}

export function yearToWords(year) {
  if (year >= 2000 && year <= 2009) {
    return year === 2000 ? 'two thousand' : `two thousand ${ONES[year - 2000]}`;
  }
  const hi = Math.floor(year / 100);
  const lo = year % 100;
  if (lo === 0) return `${numberToWords(hi)} hundred`;
  const loWords = lo < 10 ? `oh ${ONES[lo]}` : numberToWords(lo);
  return `${numberToWords(hi)} ${loWords}`;
}

// Plain numbers in Nepali sentences are said in Nepali words (343 -> तीन सय त्रिचालीस).
const NE = ('शून्य एक दुई तीन चार पाँच छ सात आठ नौ दश एघार बाह्र तेह्र चौध पन्ध्र सोह्र सत्र अठार उन्नाइस बीस एक्काइस बाइस तेइस चौबीस पच्चीस छब्बीस सत्ताइस अट्ठाइस उनन्तीस '
  + 'तीस एकतीस बत्तीस तेत्तीस चौँतीस पैँतीस छत्तीस सैँतीस अठतीस उनन्चालीस चालीस एकचालीस बयालीस त्रिचालीस चवालीस पैँतालीस छयालीस सतचालीस अठचालीस उनन्पचास '
  + 'पचास एकाउन्न बाउन्न त्रिपन्न चउन्न पचपन्न छपन्न सन्ताउन्न अन्ठाउन्न उनन्साठी साठी एकसट्ठी बयसट्ठी त्रिसट्ठी चौसट्ठी पैँसट्ठी छयसट्ठी सतसट्ठी अठसट्ठी उनन्सत्तरी '
  + 'सत्तरी एकहत्तर बहत्तर त्रिहत्तर चौहत्तर पचहत्तर छयहत्तर सतहत्तर अठहत्तर उनासी असी एकासी बयासी त्रियासी चौरासी पचासी छयासी सतासी अठासी उनान्नब्बे '
  + 'नब्बे एकानब्बे बयानब्बे त्रियानब्बे चौरानब्बे पन्चानब्बे छयानब्बे सन्तानब्बे अन्ठानब्बे उनान्सय').split(' ');
export function nepaliNumber(n) {
  if (!Number.isInteger(n) || n < 0 || n >= 1e9) return String(n);
  if (n < 100) return NE[n];
  const parts = [];
  for (const [size, word] of [[1e7, 'करोड'], [1e5, 'लाख'], [1e3, 'हजार'], [100, 'सय']]) {
    if (n >= size) { parts.push(`${nepaliNumber(Math.floor(n / size))} ${word}`); n %= size; }
  }
  if (n) parts.push(NE[n]);
  return parts.join(' ');
}

// Numbers before a unit are said the way Puran says them in English:
// 1 -> one, 256 -> two fifty-six, 105 -> one oh five, 1.5 -> one point five.
export function spokenNumber(raw) {
  const str = String(raw).replace(/,/g, '');
  if (str.includes('.')) {
    const [a, b] = str.split('.');
    return `${spokenNumber(a || '0')} point ${[...b].map((d) => ONES[Number(d)]).join(' ')}`;
  }
  const n = Number(str);
  if (!Number.isInteger(n) || n < 0) return raw;
  if (n < 100) return numberToWords(n);
  if (n < 1000) {
    const h = Math.floor(n / 100), r = n % 100;
    if (r === 0) return `${ONES[h]} hundred`;
    return `${ONES[h]} ${r < 10 ? `oh ${ONES[r]}` : numberToWords(r)}`;
  }
  if (n < 1000000) {
    const th = Math.floor(n / 1000), r = n % 1000;
    return `${spokenNumber(th)} thousand${r ? ` ${spokenNumber(r)}` : ''}`;
  }
  return raw;
}

// Units: letters as Puran says them (one जीबी, one एमबीपीएस), never "gigabyte" or "मेगा बिट प्रति सेकेन्ड".
export const UNITS = {
  gb: 'जीबी', mb: 'एमबी', kb: 'केबी', tb: 'टीबी',
  gbps: 'जीबीपीएस', mbps: 'एमबीपीएस', kbps: 'केबीपीएस',
  mah: 'एमएएच', mp: 'एमपी', ghz: 'गिगाहर्ट्ज', mhz: 'मेगाहर्ट्ज', hz: 'हर्ट्ज',
};
const UNIT_RE = Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|');

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function loadDictionary(path = DEFAULT_DICT) {
  return JSON.parse(readFileSync(path, 'utf8')).terms ?? {};
}

const LETTERS = {
  A: 'ए', B: 'बी', C: 'सी', D: 'डी', E: 'ई', F: 'एफ', G: 'जी', H: 'एच', I: 'आई', J: 'जे', K: 'के', L: 'एल', M: 'एम',
  N: 'एन', O: 'ओ', P: 'पी', Q: 'क्यू', R: 'आर', S: 'एस', T: 'टी', U: 'यू', V: 'भी', W: 'डब्लु', X: 'एक्स', Y: 'वाई', Z: 'जेड',
};
// Acronyms that are said as words, not letters.
const ACRONYM_WORDS = { PIN: 'पिन', SIM: 'सिम', NASA: 'नासा', SEBON: 'सेबोन', NEPSE: 'नेप्से', SAARC: 'सार्क', UNICEF: 'युनिसेफ', LAN: 'ल्यान', RAM: 'र्‍याम', ROM: 'रोम', GIF: 'गिफ', CAPTCHA: 'क्याप्चा' };

// Word boundary that also treats Devanagari as "not part of a Latin token".
const B_START = '(?<![A-Za-z0-9])';
const B_END = '(?![A-Za-z0-9])';

export function normalizeForTTS(text, terms = loadDictionary()) {
  let out = text;
  const kept = [];

  // 0. Escapes: {{n:2028}} stays a plain number.
  out = out.replace(/\{\{n:([^}]+)\}\}/g, (_, num) => {
    kept.push(num);
    return `\u0000${kept.length - 1}\u0000`;
  });

  // 0b. Number + unit (1 GB, 256 Kbps, 1.5Mbps) -> "one जीबी", "two fifty-six केबीपीएस".
  out = out.replace(new RegExp(`${B_START}(\\d[\\d,]*(?:\\.\\d+)?)\\s?(${UNIT_RE})${B_END}`, 'gi'),
    (_, num, unit) => `${spokenNumber(num)} ${UNITS[unit.toLowerCase()]}`);
  // A unit on its own (speed Mbps मा नापिन्छ) is said as letters too.
  out = out.replace(new RegExp(`${B_START}(gbps|mbps|kbps|mah)${B_END}`, 'gi'), (u) => UNITS[u.toLowerCase()]);

  // 1a. Acronyms (OTP, ATM, QR) -> Devanagari letter names (ओटीपी), so the voice
  //    says them quickly and the same way every time. Words like PIN stay words.
  out = out.replace(new RegExp(`${B_START}([A-Z]{2,5})${B_END}`, 'g'), (m) => (terms[m] ? m : ACRONYM_WORDS[m] ?? [...m].map((c) => LETTERS[c]).join('')));

  // 1b. Explicit dictionary terms, longest first.
  for (const term of Object.keys(terms).sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`${B_START}${escapeRegExp(term)}${B_END}`, 'g');
    out = out.replace(re, terms[term]);
  }

  // 2. Digit + Latin capitals (2FA, 5G, 4K) not in the dictionary.
  out = out.replace(new RegExp(`${B_START}(\\d)([A-Z]{1,3})${B_END}`, 'g'),
    (_, d, letters) => `${capitalize(ONES[Number(d)])} ${letters}`);

  // 3. Latin product name + number (iPhone 16, Galaxy S24 is left alone).
  out = out.replace(/([A-Za-z][A-Za-z-]*) (\d{1,2})(?![\d,.:/A-Za-z])/g,
    (m, word, num) => `${word} ${numberToWords(Number(num))}`);

  // 3b. Nepali (B.S.) fiscal years written in Devanagari, २०८२/८३ -> "दुई हजार बयासी-त्रियासी".
  const dev = (x) => Number([...x].map((c) => '०१२३४५६७८९'.indexOf(c)).join(''));
  out = out.replace(/([२][०-९]{3})\s?[\/-]\s?([०-९]{2})(?![०-९])/g, (_, y, lo) => `${nepaliNumber(dev(y))}-${nepaliNumber(dev(lo))}`);

  // 4a. Year ranges (2018-19, 2023–24, 2025/26) in English, said the way Puran says them:
  //     "Twenty twenty-five twenty-six" (no "to").
  out = out.replace(new RegExp(`${B_START}((?:19|20)\\d{2})\\s?[-–/]\\s?(\\d{2})${B_END}`, 'g'),
    (_, y, lo) => `${capitalize(yearToWords(Number(y)))} ${numberToWords(Number(lo))}`);

  // 4. Years 1900-2099 read in English.
  out = out.replace(new RegExp(`${B_START}(19|20)(\\d{2})${B_END}(?![,.]\\d)`, 'g'),
    (m) => capitalize(yearToWords(Number(m))));

  // 5. Other plain numbers (343, 16,096, रु. 75 लाख) in Nepali words. Not inside Latin tokens,
  //    decimals or escapes. "रु." stays रु (dot dropped so the voice doesn't pause): "रु पाँच सय".
  out = out.replace(/रु\.\s?/g, 'रु ');
  out = out.replace(/(?<![A-Za-z0-9.,\u0000])(?<![A-Za-z] )(\d{1,3}(?:,\d{2,3})+|\d+)(%?)(?![A-Za-z0-9\u0000]|[.,]\d)/g,
    (m, num, pct) => `${nepaliNumber(Number(num.replace(/,/g, '')))}${pct ? ' प्रतिशत' : ''}`);

  // 6. Even delivery: exclamation marks make the voice shout the last word
  //    ("अनि expire!"), so the voice gets a calm full stop instead (captions keep the original).
  out = out.replace(/\?!+/g, '?').replace(/\s*!+(?=\s|$)/g, '।');

    // Restore escapes.
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
  return out;
}

// CLI: echo "text" | node src/normalize.js
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const input = readFileSync(0, 'utf8');
  process.stdout.write(normalizeForTTS(input));
}

// ---- question tone (Eleven v4 audio tags) ----
export const QUESTION_TAG = '[asking a genuine question, the whole sentence in a questioning tone]';
export function tagQuestions(t, tag = QUESTION_TAG) {
  return t.split(/(?<=[।?!.])\s+/).map((s) => (/\?\s*$/.test(s) && !s.startsWith('[') ? `${tag} ${s}` : s)).join(' ');
}

// Drop the [audio tag] characters (and the space after each) so the alignment matches the spoken text.
export function stripTags(a) {
  if (!a?.characters) return a;
  const keep = [];
  let inTag = false;
  a.characters.forEach((c, i) => {
    if (c === '[') inTag = true;
    else if (inTag && c === ']') { inTag = false; if (a.characters[i + 1] === ' ') a.characters[i + 1] = '\u0000'; }
    else if (!inTag && c !== '\u0000') keep.push(i);
  });
  return {
    characters: keep.map((i) => a.characters[i]),
    character_start_times_seconds: keep.map((i) => a.character_start_times_seconds[i]),
    character_end_times_seconds: keep.map((i) => a.character_end_times_seconds[i]),
  };
}
