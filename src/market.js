// Community marketplace. Creators sign with their Solana wallet; buyers pay the creator directly in SOL.
// DAVRO never holds funds: the Worker only reads the payment on chain and issues an install key.
import { json, bad, rateLimit, verifySol, sha256hex, randHex, isAddr, clean } from "./util.js";
import { AGENT } from "./agents.js";
import { checkTransfer } from "./sol.js";
import { isHolder, mintOf } from "./holder.js";

export const CATS = ["Interface", "Animation", "Identity", "3D", "Gameplay", "Video", "Server", "Security", "Testing", "Speed", "Data", "Smart contracts", "Writing", "Other"];
const SLUG = /^[a-z0-9][a-z0-9-]{2,31}$/;
const fresh = (ts) => Number.isFinite(+ts) && Math.abs(Date.now() - +ts) < 10 * 60 * 1000;
export const publishMsg = (slug, price, hash, ts) => `DAVRO publish\nslug: ${slug}\nprice: ${price}\nhash: ${hash}\nts: ${ts}`;
export const unlistMsg = (slug, ts) => `DAVRO unlist\nslug: ${slug}\nts: ${ts}`;
export const licenseMsg = (slug, ts) => `DAVRO license\nslug: ${slug}\nts: ${ts}`;

const getIndex = async (env) => (await env.DB.get("mk:index", "json")) || [];
export const getListing = (env, slug) => env.DB.get("mk:" + slug, "json");
const pub = (l) => ({ slug: l.slug, name: l.name, desc: l.desc, cat: l.cat, price: l.price, seller: l.seller, created: l.created, updated: l.updated, sales: l.sales || 0, installs: l.installs || 0, size: l.size });

// Creators who hold the DAVRO token get a Holder badge and are listed first (balances cached 10 min).
async function holderSellers(env, sellers) {
  const out = new Set();
  if (!mintOf(env)) return out;
  await Promise.all([...new Set(sellers)].slice(0, 60).map(async (w) => { if (await isHolder(env, w)) out.add(w); }));
  return out;
}

export async function listMarket(env, q = "") {
  const idx = await getIndex(env);
  const all = (await Promise.all(idx.slice(0, 300).map((s) => getListing(env, s)))).filter(Boolean).map(pub);
  const t = q.toLowerCase().trim();
  const hits = t ? all.filter((l) => (l.name + " " + l.desc + " " + l.cat + " " + l.slug).toLowerCase().includes(t)) : all;
  const hs = await holderSellers(env, hits.map((l) => l.seller));
  hits.forEach((l) => { l.holder = hs.has(l.seller); });
  return [...hits.filter((l) => l.holder), ...hits.filter((l) => !l.holder)];
}

// Returns the skill text when the key (or free price) allows it, else null.
export async function marketContent(env, slug, key) {
  const l = await getListing(env, slug);
  if (!l) return null;
  if (l.price > 0) {
    const lic = key && (await env.DB.get("lic:" + key, "json"));
    if (!lic || lic.slug !== slug) return { denied: true, listing: l };
  }
  return { listing: l, content: await env.DB.get("mkc:" + slug) };
}

export async function marketApi(req, env, url) {
  const p = url.pathname;
  if (p === "/api/market" && req.method === "GET") return json({ listings: await listMarket(env, url.searchParams.get("q") || ""), categories: CATS });

  const m = p.match(/^\/api\/market\/([a-z0-9-]+)$/);
  if (m && req.method === "GET") {
    const l = await getListing(env, m[1]);
    if (!l) return bad("listing not found", 404);
    const out = pub(l);
    out.holder = await isHolder(env, l.seller);
    if (l.price === 0) out.content = await env.DB.get("mkc:" + l.slug);
    else out.preview = ((await env.DB.get("mkc:" + l.slug)) || "").slice(0, 280);
    return json(out);
  }

  if (req.method !== "POST") return null;
  const b = await req.json().catch(() => ({}));

  if (p === "/api/market/publish") {
    if (!(await rateLimit(env, req, "publish", 1))) return bad("one publish per minute, try again shortly", 429);
    const slug = clean(b.slug, 40).toLowerCase(), name = clean(b.name, 48), desc = clean(b.desc, 280), cat = CATS.includes(b.cat) ? b.cat : "Other";
    const content = String(b.content || "").replace(/\r\n/g, "\n").slice(0, 60000), wallet = String(b.wallet || ""), ts = String(b.ts || "");
    const price = Math.round(Number(b.price) * 1000) / 1000;
    if (!SLUG.test(slug)) return bad("slug: 3 to 32 characters, lowercase letters, digits and dashes");
    if (AGENT[slug]) return bad("this slug is reserved by an official agent");
    if (name.length < 2) return bad("name is too short");
    if (desc.length < 20) return bad("description: at least 20 characters");
    if (content.trim().length < 200) return bad("skill content: at least 200 characters of instructions");
    if (!Number.isFinite(price) || price < 0 || price > 50) return bad("price: between 0 and 50 SOL");
    if (!isAddr(wallet)) return bad("connect a Solana wallet");
    if (!fresh(ts)) return bad("signature expired, sign again");
    const hash = await sha256hex(content);
    if (!(await verifySol(wallet, publishMsg(slug, price, hash, ts), String(b.sig || "")))) return bad("wallet signature is not valid", 401);
    const old = await getListing(env, slug);
    if (old && old.seller !== wallet) return bad("this slug belongs to another creator");
    const now = Date.now();
    const l = { slug, name, desc, cat, price, seller: wallet, created: old?.created || now, updated: now, sales: old?.sales || 0, installs: old?.installs || 0, hash, size: content.length };
    await env.DB.put("mkc:" + slug, content);
    await env.DB.put("mk:" + slug, JSON.stringify(l));
    const idx = (await getIndex(env)).filter((s) => s !== slug); idx.unshift(slug);
    await env.DB.put("mk:index", JSON.stringify(idx.slice(0, 2000)));
    return json({ ok: true, listing: pub(l) });
  }

  if (p === "/api/market/unlist") {
    const slug = clean(b.slug, 40), ts = String(b.ts || ""), l = await getListing(env, slug);
    if (!l) return bad("listing not found", 404);
    if (!fresh(ts)) return bad("signature expired, sign again");
    if (!(await verifySol(l.seller, unlistMsg(slug, ts), String(b.sig || "")))) return bad("only the creator can unlist", 401);
    await env.DB.delete("mk:" + slug);
    await env.DB.put("mk:index", JSON.stringify((await getIndex(env)).filter((s) => s !== slug)));
    return json({ ok: true });
  }

  if (p === "/api/market/buy") {
    if (!(await rateLimit(env, req, "buy", 30))) return bad("slow down", 429);
    const slug = clean(b.slug, 40), buyer = String(b.buyer || ""), tx = String(b.tx || "");
    const l = await getListing(env, slug);
    if (!l) return bad("listing not found", 404);
    if (l.price === 0) return bad("this skill is free, install it directly");
    if (!isAddr(buyer)) return bad("bad buyer wallet");
    if (!/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(tx)) return bad("bad transaction signature");
    const used = await env.DB.get("tx:" + tx);
    if (used) {
      const tok = await env.DB.get(`own:${buyer}:${slug}`);
      if (used === slug && tok) return json({ ok: true, key: tok });
      return bad("this transaction was already used", 409);
    }
    const c = await checkTransfer(env, tx, buyer, l.seller, Math.round(l.price * 1e9));
    if (!c.ok) return json({ error: c.why, pending: !!c.pending }, c.pending ? 202 : 400);
    await env.DB.put("tx:" + tx, slug);
    let key = await env.DB.get(`own:${buyer}:${slug}`);
    if (!key) {
      key = randHex(20);
      await env.DB.put("lic:" + key, JSON.stringify({ slug, buyer, tx, ts: Date.now() }));
      await env.DB.put(`own:${buyer}:${slug}`, key);
    }
    l.sales = (l.sales || 0) + 1;
    await env.DB.put("mk:" + slug, JSON.stringify(l));
    return json({ ok: true, key });
  }

  if (p === "/api/market/license") {
    const slug = clean(b.slug, 40), wallet = String(b.wallet || ""), ts = String(b.ts || "");
    if (!isAddr(wallet)) return bad("connect a Solana wallet");
    if (!fresh(ts)) return bad("signature expired, sign again");
    if (!(await verifySol(wallet, licenseMsg(slug, ts), String(b.sig || "")))) return bad("wallet signature is not valid", 401);
    const l = await getListing(env, slug);
    if (l && l.seller === wallet) {
      let key = await env.DB.get(`own:${wallet}:${slug}`);
      if (!key) { key = randHex(20); await env.DB.put("lic:" + key, JSON.stringify({ slug, buyer: wallet, tx: "creator", ts: Date.now() })); await env.DB.put(`own:${wallet}:${slug}`, key); }
      return json({ ok: true, key });
    }
    const key = await env.DB.get(`own:${wallet}:${slug}`);
    return key ? json({ ok: true, key }) : bad("no purchase of this skill found for this wallet", 404);
  }
  return null;
}
