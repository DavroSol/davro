// Holder access: wallets holding at least HOLD_MIN of the DAVRO token (mint in env.CA) get higher limits
// in the Workshop and the Inspection, plus a Holder badge and top placement in the market.
// The holding is read on Solana mainnet; nothing is locked, staked or transferred.
import { json, bad, verifySol, randHex, isAddr } from "./util.js";
import { solRpc } from "./sol.js";

export const LIMITS = {
  open: { auditPerMin: 8, buildPerMin: 4 },
  holder: { auditPerMin: 30, buildPerMin: 10, buildPerDay: 40 },
};
const SESSION_TTL = 86400, BAL_TTL = 600;
const fresh = (ts) => Number.isFinite(+ts) && Math.abs(Date.now() - +ts) < 10 * 60 * 1000;

export const holderMsg = (wallet, ts) => `DAVRO holder\nwallet: ${wallet}\nts: ${ts}`;
export const mintOf = (env) => (isAddr(env.CA || "") ? env.CA : "");
export const minOf = (env) => { const n = Number(env.HOLD_MIN); return Number.isFinite(n) && n > 0 ? n : 1_000_000; };

// Sums every token account of one mint (getTokenAccountsByOwner, jsonParsed) into a UI amount.
export function sumBalance(result) {
  let raw = 0n, dec = 0;
  for (const a of result?.value || []) {
    const t = a.account?.data?.parsed?.info?.tokenAmount;
    if (!t) continue;
    raw += BigInt(t.amount || "0"); dec = t.decimals ?? dec;
  }
  return Number(raw) / 10 ** dec;
}

export async function tokenBalance(env, wallet, { cached = true } = {}) {
  const mint = mintOf(env);
  if (!mint || !isAddr(wallet)) return 0;
  const k = "hb:" + wallet;
  if (cached) { const c = await env.DB.get(k); if (c !== null) return Number(c); }
  const r = await solRpc(env, "getTokenAccountsByOwner", [wallet, { mint }, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const bal = sumBalance(r);
  await env.DB.put(k, String(bal), { expirationTtl: BAL_TTL });
  return bal;
}

export async function isHolder(env, wallet, opts) {
  if (!mintOf(env)) return false;
  try { return (await tokenBalance(env, wallet, opts)) >= minOf(env); } catch { return false; }
}

// Wallet behind the x-davro-holder session header, if it still holds enough.
export async function holderFromReq(env, req) {
  const tok = req.headers.get("x-davro-holder") || "";
  if (!/^[0-9a-f]{40}$/.test(tok) || !mintOf(env)) return null;
  const wallet = await env.DB.get("hs:" + tok);
  return wallet && (await isHolder(env, wallet)) ? wallet : null;
}

export async function holderApi(req, env, url) {
  const p = url.pathname;
  if (p === "/api/holder/config") return json({ mint: mintOf(env), min: minOf(env), live: !!mintOf(env), limits: LIMITS });
  if (p === "/api/holder/session") {
    const wallet = await holderFromReq(env, req);
    if (!wallet) return json({ holder: false });
    return json({ holder: true, wallet, balance: await tokenBalance(env, wallet), min: minOf(env) });
  }
  if (p === "/api/holder/verify" && req.method === "POST") {
    if (!mintOf(env)) return bad("holder verification starts with the token contract", 409);
    const b = await req.json().catch(() => ({}));
    const wallet = String(b.wallet || ""), ts = String(b.ts || "");
    if (!isAddr(wallet)) return bad("connect a Solana wallet");
    if (!fresh(ts)) return bad("signature expired, sign again");
    if (!(await verifySol(wallet, holderMsg(wallet, ts), String(b.sig || "")))) return bad("wallet signature is not valid", 401);
    let balance;
    try { balance = await tokenBalance(env, wallet, { cached: false }); } catch { return bad("Solana RPC unavailable, try again", 503); }
    const min = minOf(env);
    if (balance < min) return json({ ok: true, holder: false, balance, min });
    const token = randHex(20);
    await env.DB.put("hs:" + token, wallet, { expirationTtl: SESSION_TTL });
    return json({ ok: true, holder: true, balance, min, token, until: Date.now() + SESSION_TTL * 1000 });
  }
  return null;
}
