// Login of the published page. The page is public (GitHub Pages), so nothing in it can be secret. What opens the ideas is
// a GitHub key (fine-grained token, only robotlabs/ideas, Contents read+write). login.json carries that key ENCRYPTED with
// username + password (PBKDF2-SHA256, 600k rounds → AES-GCM 256): typing them in the page decrypts the key, which then
// stays in this browser (localStorage) until "Log out". Wrong username or password = the decryption fails.
// login.json is made on the Mac by scripts/login.js (npm run home:login), which uses this same file.

const enc = new TextEncoder();
const dec = new TextDecoder();
export const KDF_ITER = 600000;

const toB64 = (u8) => btoa(String.fromCharCode(...u8));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(user, pass, salt, iterations) {
  const secret = enc.encode(String(user).trim().toLowerCase() + "\n" + String(pass));
  const base = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealLogin({ user, pass, token, repo = "robotlabs/ideas" }) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(user, pass, salt, KDF_ITER);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify({ token }))));
  return { v: 1, repo, kdf: "PBKDF2-SHA256", iter: KDF_ITER, salt: toB64(salt), iv: toB64(iv), data: toB64(data), made: new Date().toISOString().slice(0, 10) };
}

// → the GitHub key, or throws Error("wrong") for a wrong username/password.
export async function openLogin(sealed, user, pass) {
  const key = await deriveKey(user, pass, fromB64(sealed.salt), sealed.iter || KDF_ITER);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(sealed.iv) }, key, fromB64(sealed.data));
  } catch {
    throw new Error("wrong");
  }
  return JSON.parse(dec.decode(plain)).token;
}
