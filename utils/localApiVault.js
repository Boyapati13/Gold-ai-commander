// Versioned, passphrase-protected, per-profile local vault. No plaintext or key material is persisted.
const VERSION = 1;
const ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
export const vaultStorageKey = profile => `aurum.local-vault.v1.${encodeURIComponent(profile)}.tauric`;
export const validApiKey = value => typeof value === 'string' && /^[\x21-\x7e]{8,512}$/.test(value);
const validPhrase = value => typeof value === 'string' && value.length >= 12 && value.length <= 256;
const b64 = bytes => btoa(String.fromCharCode(...bytes));
function bytes(s, length, max = length) {
  if (typeof s !== 'string' || s.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw Error('Invalid vault');
  const value = Uint8Array.from(atob(s), c => c.charCodeAt(0));
  if (value.length < length || value.length > max) throw Error('Invalid vault');
  return value;
}
function secureCrypto() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto.getRandomValues) throw Error('Secure storage unavailable');
  return globalThis.crypto;
}
async function derive(phrase, salt, usage) {
  const c = secureCrypto();
  const material = await c.subtle.importKey('raw', enc.encode(phrase), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey({name:'PBKDF2', salt, iterations:ITERATIONS, hash:'SHA-256'}, material, {name:'AES-GCM',length:256}, false, [usage]);
}
export async function sealApiKey(key, phrase, profile) {
  if (!validApiKey(key) || !validPhrase(phrase)) throw Error('Invalid credentials');
  const c = secureCrypto(), salt = c.getRandomValues(new Uint8Array(16)), iv = c.getRandomValues(new Uint8Array(12));
  const k = await derive(phrase, salt, 'encrypt');
  const ciphertext = await c.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(vaultStorageKey(profile))}, k, enc.encode(key));
  return JSON.stringify({v:VERSION,salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(ciphertext))});
}
export async function openApiKey(raw, phrase, profile) {
  try {
    if (!validPhrase(phrase) || typeof raw !== 'string' || raw.length > 2000) throw Error('Invalid vault');
    const record = JSON.parse(raw);
    if(record?.v !== VERSION) throw Error('Invalid vault');
    const salt=bytes(record.salt,16), iv=bytes(record.iv,12), ciphertext=bytes(record.ciphertext,24,528);
    const k=await derive(phrase,salt,'decrypt');
    const value=dec.decode(await secureCrypto().subtle.decrypt({name:'AES-GCM',iv,additionalData:enc.encode(vaultStorageKey(profile))},k,ciphertext));
    if(!validApiKey(value))throw Error('Invalid vault');
    return value;
  } catch { throw Error('Could not unlock saved key'); }
}
