// DAVRO Worker: site, install scripts, raw skills, MCP server, audit, builder, marketplace, holder access.
import { json, bad, text, preflight, rateLimit, bump } from "./util.js";
import { AGENTS, AGENT, skillMd, cursorMdc, agentsBlock } from "./agents.js";
import { shScript, psScript } from "./install.js";
import { audit } from "./audit.js";
import { build, MODELS } from "./build.js";
import { mcp } from "./mcp.js";
import { marketApi, marketContent, getListing, publishMsg, unlistMsg, licenseMsg } from "./market.js";
import { solRpc, accountInfo, checkTransfer } from "./sol.js";
import { holderApi, holderFromReq, holderMsg, LIMITS } from "./holder.js";

const BUILD_DAILY = 200;
const pubAgent = (a, installs) => ({ id: a.id, name: a.name, discipline: a.discipline, desc: a.desc, installs });

async function api(req, env, url, origin) {
  const p = url.pathname;
  if (p === "/api/status") {
    let rpc = "ok"; try { await solRpc(env, "getSlot", []); } catch (e) { rpc = "down: " + e.message; }
    return json({ ok: true, agents: AGENTS.length, solanaRpc: rpc, privateRpc: !!env.SOL_RPC, ai: !!env.AI, time: Date.now() });
  }
  if (p === "/api/ca") return json({ ca: env.CA || "" });
  if (p === "/api/agents") {
    const n = await Promise.all(AGENTS.map((a) => env.DB.get("n:inst:" + a.id)));
    return json({ agents: AGENTS.map((a, i) => pubAgent(a, +(n[i] || 0))) });
  }
  const am = p.match(/^\/api\/agents\/([a-z0-9-]+)$/);
  if (am) { const a = AGENT[am[1]]; return a ? json({ ...pubAgent(a, +((await env.DB.get("n:inst:" + a.id)) || 0)), skill: skillMd(a) }) : bad("unknown agent", 404); }
  if (p === "/api/stats") {
    const [inst, audits, builds, idx] = await Promise.all([
      Promise.all(AGENTS.map((a) => env.DB.get("n:inst:" + a.id))).then((l) => l.reduce((s, v) => s + +(v || 0), 0)),
      env.DB.get("n:audits"), env.DB.get("n:builds"), env.DB.get("mk:index", "json"),
    ]);
    return json({ agents: AGENTS.length, installs: inst, audits: +(audits || 0), builds: +(builds || 0), listings: (idx || []).length });
  }
  if (p === "/api/audit" && req.method === "POST") {
    const h = await holderFromReq(env, req), lim = h ? LIMITS.holder.auditPerMin : LIMITS.open.auditPerMin;
    if (!(await rateLimit(env, req, h ? "audith" : "audit", lim))) return bad(`${lim} audits per minute, wait a moment`, 429);
    const b = await req.json().catch(() => ({}));
    try { const r = await audit(b.url); await bump(env, "n:audits"); return json(r); } catch (e) { return bad(String(e.message || e)); }
  }
  if (p === "/api/build" && req.method === "POST") {
    const h = await holderFromReq(env, req), today = new Date().toISOString().slice(0, 10);
    // holders build on their own daily quota; everyone else shares the open daily capacity
    const day = h ? `n:hbuild:${h}:${today}` : "n:build:" + today, cap = h ? LIMITS.holder.buildPerDay : BUILD_DAILY;
    const perMin = h ? LIMITS.holder.buildPerMin : LIMITS.open.buildPerMin;
    if (!(await rateLimit(env, req, h ? "buildh" : "build", perMin))) return bad(`${perMin} builds per minute, wait a moment`, 429);
    if (+((await env.DB.get(day)) || 0) >= cap) return bad(h ? `you used your ${cap} holder builds today, they reset at 00:00 UTC` : "the builder reached its daily capacity, it resets at 00:00 UTC", 429);
    const b = await req.json().catch(() => ({}));
    try {
      const r = await build(env, b);
      await env.DB.put(day, String(+((await env.DB.get(day)) || 0) + 1), { expirationTtl: 172800 });
      await bump(env, "n:builds");
      return json(r);
    } catch (e) { return bad(String(e.message || e), 503); }
  }
  if (p === "/api/models") return json({ models: MODELS.map(({ id, label }) => ({ id, label })) });
  if (p === "/api/account") {
    try { return json(await accountInfo(env, url.searchParams.get("address") || "")); } catch (e) { return bad(String(e.message || e)); }
  }
  if (p === "/api/blockhash") {
    if (!(await rateLimit(env, req, "bh", 30))) return bad("slow down", 429);
    try { const r = await solRpc(env, "getLatestBlockhash", [{ commitment: "confirmed" }]); return json(r.value); } catch (e) { return bad("Solana RPC unavailable, try again", 503); }
  }
  if (p === "/api/messages") {
    // lets the site build the exact text the wallet signs
    const s = url.searchParams;
    const t = s.get("type"), slug = s.get("slug") || "", ts = s.get("ts") || "";
    if (t === "publish") return json({ message: publishMsg(slug, s.get("price") || "0", s.get("hash") || "", ts) });
    if (t === "unlist") return json({ message: unlistMsg(slug, ts) });
    if (t === "license") return json({ message: licenseMsg(slug, ts) });
    if (t === "holder") return json({ message: holderMsg(s.get("wallet") || "", ts) });
    return bad("unknown type");
  }
  if (p === "/api/ops/checktx") {
    // used by live.mjs to verify the payment check against a real mainnet transfer
    if (!env.OPS_KEY || req.headers.get("x-ops") !== env.OPS_KEY) return bad("forbidden", 403);
    const s = url.searchParams;
    return json(await checkTransfer(env, s.get("sig"), s.get("from"), s.get("to"), +s.get("lamports"), 10 ** 9));
  }
  if (p.startsWith("/api/market")) return marketApi(req, env, url);
  if (p.startsWith("/api/holder")) return holderApi(req, env, url);
  return null;
}

// /i/<agent>  /i/<agent>.ps1  /i/m/<slug>?k=  /i/m/<slug>.ps1?k=
async function installer(env, url, origin) {
  const m = url.pathname.match(/^\/i\/(m\/)?([a-z0-9-]+)(\.ps1|\.sh)?$/);
  if (!m) return text("not found\n", undefined, 404);
  const [, market, id, ext] = m, ps = ext === ".ps1";
  let o;
  if (market) {
    const l = await getListing(env, id);
    if (!l) return text("echo 'DAVRO: listing not found'\n", undefined, 404);
    const k = url.searchParams.get("k") || "";
    if (l.price > 0 && !(k && (await env.DB.get("lic:" + k, "json"))?.slug === id)) return text(ps ? "Write-Host 'DAVRO: this skill needs a purchase key. Buy it on davro.xyz'\n" : "echo 'DAVRO: this skill needs a purchase key. Buy it on davro.xyz'; exit 1\n", undefined, 403);
    o = { origin, id: "davro-m-" + id, raw: `${origin}/raw/m/${id}`, q: k ? "?k=" + k : "", tag: "davro:m:" + id, label: l.name };
    l.installs = (l.installs || 0) + 1; await env.DB.put("mk:" + id, JSON.stringify(l));
  } else {
    const a = AGENT[id];
    if (!a) return text("echo 'DAVRO: unknown agent'\n", undefined, 404);
    o = { origin, id: "davro-" + id, raw: `${origin}/raw/${id}`, tag: "davro:" + id, label: a.name + " agent" };
    await bump(env, "n:inst:" + id);
  }
  return text(ps ? psScript(o) : shScript(o), ps ? "text/plain; charset=utf-8" : "text/x-shellscript; charset=utf-8");
}

// /raw/<agent>/<file>  /raw/m/<slug>/<file>?k=
async function raw(env, url) {
  const m = url.pathname.match(/^\/raw\/(m\/)?([a-z0-9-]+)\/(SKILL\.md|cursor\.mdc|agents\.md)$/);
  if (!m) return text("not found\n", undefined, 404);
  const [, market, id, file] = m;
  let a;
  if (market) {
    const r = await marketContent(env, id, url.searchParams.get("k") || "");
    if (!r || !r.content) return text(r?.denied ? "purchase key required\n" : "not found\n", undefined, r?.denied ? 403 : 404);
    a = { id: "m-" + id, desc: r.listing.desc, body: r.content.trim() + "\n" };
    if (file === "agents.md") return text(agentsBlock(a, "davro:m:" + id), "text/markdown; charset=utf-8");
  } else {
    a = AGENT[id];
    if (!a) return text("not found\n", undefined, 404);
    if (file === "agents.md") return text(agentsBlock(a), "text/markdown; charset=utf-8");
  }
  return text(file === "SKILL.md" ? skillMd(a) : cursorMdc(a), "text/markdown; charset=utf-8");
}

function llms(origin) {
  return `# DAVRO\n\nExpert agents (skills) for Claude Code, Cursor, Codex and VS Code, a hosted MCP server, and a Solana marketplace for community skills.\n\n## Install an agent\ncurl -fsSL ${origin}/i/<id> | sh\nWindows: irm ${origin}/i/<id>.ps1 | iex\n\n## MCP\nclaude mcp add --transport http davro ${origin}/mcp\n\n## Agents\n${AGENTS.map((a) => `- ${a.id}: ${a.desc}`).join("\n")}\n\n## Raw skills\n${origin}/raw/<id>/SKILL.md\n`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = env.ORIGIN || url.origin;
    const p = url.pathname;
    try {
      if (req.method === "OPTIONS" && !p.startsWith("/mcp")) return preflight();
      if (p === "/mcp" || p === "/mcp/") return await mcp(req, env);
      if (p.startsWith("/api/")) return (await api(req, env, url, origin)) || bad("not found", 404);
      if (p.startsWith("/i/")) return await installer(env, url, origin);
      if (p.startsWith("/raw/")) return await raw(env, url);
      if (p === "/llms.txt") return text(llms(origin));
    } catch (e) {
      return bad(String(e.message || e), 500);
    }
    return env.ASSETS.fetch(req);
  },
};
