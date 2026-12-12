/**
 * The "login". Your GitHub token is encrypted with a key derived from your passphrase
 * (PBKDF2-SHA256, 600k iterations, AES-GCM) and kept in this browser's localStorage.
 * The passphrase is never stored. GitHub itself checks the token on every request,
 * so the page holds no data until you unlock it.
 */
export interface VaultConfig {
  login: string;
  dataRepo: string;
  dataBranch: string;
  codeRepo: string;
}

interface StoredVault extends VaultConfig {
  v: 1;
  salt: string;
  iv: string;
  data: string;
}

const KEY = 'jobbot.vault';
const SESSION = 'jobbot.session';
const ITERATIONS = 600_000;

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(passphrase: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export function storedConfig(): VaultConfig | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { login, dataRepo, dataBranch, codeRepo } = JSON.parse(raw) as StoredVault;
    return { login, dataRepo, dataBranch, codeRepo };
  } catch {
    return null;
  }
}

export async function saveVault(token: string, passphrase: string, cfg: VaultConfig) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
  const vault: StoredVault = { v: 1, ...cfg, salt: b64(salt), iv: b64(iv), data: b64(data) };
  localStorage.setItem(KEY, JSON.stringify(vault));
  sessionStorage.setItem(SESSION, token);
}

export async function unlockVault(passphrase: string): Promise<string> {
  const raw = localStorage.getItem(KEY);
  if (!raw) throw new Error('No saved login on this device');
  const v = JSON.parse(raw) as StoredVault;
  try {
    const key = await deriveKey(passphrase, unb64(v.salt));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) as BufferSource }, key, unb64(v.data) as BufferSource);
    const token = new TextDecoder().decode(plain);
    sessionStorage.setItem(SESSION, token);
    return token;
  } catch {
    throw new Error('Wrong passphrase');
  }
}

/** The unlocked token lives only for this tab session. */
export function sessionToken(): string | null {
  return sessionStorage.getItem(SESSION);
}

export function lock() {
  sessionStorage.removeItem(SESSION);
}

export function forgetDevice() {
  sessionStorage.removeItem(SESSION);
  localStorage.removeItem(KEY);
}
