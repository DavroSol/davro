export const BRAND = "DAVRO";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version, x-davro-holder", "access-control-allow-methods": "GET, POST, OPTIONS" };
export const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", ...CORS, ...h } });
export const bad = (m, s = 400) => json({ error: m }, s);
export const text = (t, type = "text/plain; charset=utf-8", s = 200, h = {}) => new Response(t, { status: s, headers: { "content-type": type, ...CORS, "cache-control": "no-store", ...h } });
export const preflight = () => new Response(null, { status: 204, headers: CORS });

export async function rateLimit(env, req, key, perMin) {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  const k = `rl:${key}:${ip}:${Math.floor(Date.now() / 60000)}`;
  const n = parseInt((await env.DB.get(k)) || "0", 10);
  if (n >= perMin) return false;
  await env.DB.put(k, String(n + 1), { expirationTtl: 120 });
  return true;
}
export async function bump(env, key, by = 1) {
  const n = parseInt((await env.DB.get(key)) || "0", 10) + by;
  await env.DB.put(key, String(n));
  return n;
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58decode(s) {
  if (typeof s !== "string" || !s) throw new Error("bad base58");
  const bytes = [];
  for (const c of s) {
    const v = B58.indexOf(c); if (v < 0) throw new Error("bad base58");
    let carry = v;
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 255; carry >>= 8; }
    while (carry) { bytes.push(carry & 255); carry >>= 8; }
  }
  for (const c of s) { if (c === "1") bytes.push(0); else break; }
  return new Uint8Array(bytes.reverse());
}
export function b58encode(u8) {
  const digits = [];
  for (const b of u8) {
    let carry = b;
    for (let i = 0; i < digits.length; i++) { carry += digits[i] << 8; digits[i] = carry % 58; carry = (carry / 58) | 0; }
    while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  let out = ""; for (const b of u8) { if (b === 0) out += "1"; else break; }
  return out + digits.reverse().map((d) => B58[d]).join("");
}
export const isAddr = (s) => { try { return typeof s === "string" && s.length >= 32 && s.length <= 44 && b58decode(s).length === 32; } catch { return false; } };

export async function sha256hex(str) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const randHex = (n = 16) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

// Verifies a Phantom signMessage signature (ed25519). sig: base58 or hex.
export async function verifySol(wallet, message, sig) {
  const pk = b58decode(wallet);
  let s; try { s = /^[0-9a-f]{128}$/i.test(sig) ? Uint8Array.from(sig.match(/../g).map((h) => parseInt(h, 16))) : b58decode(sig); } catch { return false; }
  if (pk.length !== 32 || s.length !== 64) return false;
  for (const alg of [{ name: "Ed25519" }, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }]) {
    try {
      const key = await crypto.subtle.importKey("raw", pk, alg, false, ["verify"]);
      return await crypto.subtle.verify(alg.name === "Ed25519" ? "Ed25519" : alg, key, s, new TextEncoder().encode(message));
    } catch (e) { /* try next */ }
  }
  return false;
}

export const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
