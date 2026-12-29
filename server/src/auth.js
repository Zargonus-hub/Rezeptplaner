import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const kdf = promisify(scrypt);

export const DAY = 864e5;
export const sha = s => createHash('sha256').update(s).digest('hex');
export const newId = () => randomBytes(12).toString('base64url');
export const newToken = () => randomBytes(32).toString('base64url');

// Codes zum Abtippen: 12 Zeichen ohne leicht verwechselbare Buchstaben und Ziffern (rund 59 Bit).
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 == 0 ? '-' : '') + ABC[randomInt(ABC.length)]).join('');
export const codeHash = c => sha(String(c).toUpperCase().replace(/[^A-Z0-9]/g, ''));

// scrypt mit OWASP-Werten, 32 MB je Vorgang. Nur zwei gleichzeitig, damit viele Anfragen den Speicher nicht füllen.
const P = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let active = 0; const wait = [];
async function limited(fn) {
  if (active >= 2) await new Promise(r => wait.push(r)); else active++;
  try { return await fn(); } finally { const n = wait.shift(); if (n) n(); else active--; }
}
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const h = await limited(() => kdf(pw.normalize('NFKC'), salt, 32, P));
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}
const DUMMY = `scrypt$${randomBytes(16).toString('base64')}$${randomBytes(32).toString('base64')}`;
// Ohne Konto wird trotzdem gerechnet, damit die Antwortzeit nicht verrät, ob es die Adresse gibt.
export async function checkPassword(stored, pw) {
  const [, salt, h] = (stored || DUMMY).split('$');
  const x = await limited(() => kdf(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, P));
  return timingSafeEqual(x, Buffer.from(h, 'base64')) && !!stored;
}

// Einfache Bremse gegen Durchprobieren: höchstens max Versuche je Schlüssel und Zeitfenster.
export function limiter() {
  const m = new Map();
  setInterval(() => { const n = Date.now(); for (const [k, v] of m) if (v.until < n) m.delete(k); }, 6e4).unref();
  return (key, max, ms) => {
    const n = Date.now(); let v = m.get(key);
    if (!v || v.until < n) m.set(key, v = { c: 0, until: n + ms });
    return ++v.c <= max;
  };
}
