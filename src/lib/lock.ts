import type { Cipher, Note } from './types';

/**
 * Locked notes are encrypted with AES-GCM using a key derived from the passcode (PBKDF2, SHA-256).
 * The passcode itself is never stored; it is checked by decrypting an existing locked note.
 * After unlocking, it stays in memory until the app is locked again or sits idle for 5 minutes.
 */

const ITERATIONS = 210_000;
const IDLE_MS = 5 * 60_000;

let passcode: string | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const keys = new Map<string, Promise<CryptoKey>>();

export interface Plain {
  content: unknown;
  text: string;
}
/** Decrypted copies of locked notes, while the session is unlocked. */
const plain = new Map<string, { updatedAt: number; value: Plain }>();

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function key(pass: string, salt: string) {
  const id = `${pass}\u0000${salt}`;
  let k = keys.get(id);
  if (!k) {
    k = crypto.subtle
      .importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey'])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: unb64(salt), iterations: ITERATIONS, hash: 'SHA-256' },
          base,
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt'],
        ),
      );
    keys.set(id, k);
  }
  return k;
}

/** One salt per device session keeps key derivation to once per passcode entry. */
let sessionSalt: string | null = null;

export async function encrypt(value: Plain, pass = passcode): Promise<Cipher> {
  if (!pass) throw new Error('locked');
  sessionSalt ??= b64(crypto.getRandomValues(new Uint8Array(16)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await key(pass, sessionSalt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(value)));
  return { salt: sessionSalt, iv: b64(iv), data: b64(data) };
}

export async function decrypt(c: Cipher, pass = passcode): Promise<Plain> {
  if (!pass) throw new Error('locked');
  const k = await key(pass, c.salt);
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(c.iv) }, k, unb64(c.data));
  return JSON.parse(dec.decode(out));
}

export function currentPasscode() {
  return passcode;
}

export function isUnlocked() {
  return passcode !== null;
}

/** True once any note (on either device) has been locked, so a passcode exists. */
export function passcodeExists(notes: Note[]) {
  return notes.some((n) => !n.deleted && n.locked && n.cipher);
}

/** Checks the passcode against an existing locked note; with none, any passcode becomes the new one. */
export async function unlock(pass: string, notes: Note[]): Promise<boolean> {
  const sample = notes.find((n) => !n.deleted && n.locked && n.cipher);
  if (sample) {
    try {
      await decrypt(sample.cipher!, pass);
    } catch {
      return false;
    }
  }
  passcode = pass;
  touch();
  emit();
  return true;
}

export function lockNow() {
  passcode = null;
  plain.clear();
  keys.clear();
  sessionSalt = null;
  clearTimeout(idleTimer);
  emit();
}

/** Keeps the session open while the user is active. */
export function touch() {
  clearTimeout(idleTimer);
  if (passcode) idleTimer = setTimeout(lockNow, IDLE_MS);
}

export async function readLocked(n: Note): Promise<Plain | null> {
  if (!n.cipher || !passcode) return null;
  const hit = plain.get(n.id);
  if (hit && hit.updatedAt === n.updatedAt) return hit.value;
  try {
    const value = await decrypt(n.cipher);
    plain.set(n.id, { updatedAt: n.updatedAt, value });
    return value;
  } catch {
    return null;
  }
}

export function remember(n: Note, value: Plain) {
  plain.set(n.id, { updatedAt: n.updatedAt, value });
}

export function subscribeLock(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function emit() {
  listeners.forEach((l) => l());
}
