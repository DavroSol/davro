// DAVRO MCP server: Streamable HTTP transport, stateless JSON answers. No key needed.
// Claude Code: claude mcp add --transport http davro https://davro.xyz/mcp
import { AGENTS, AGENT, skillMd } from "./agents.js";
import { audit, auditText } from "./audit.js";
import { accountInfo, accountText } from "./sol.js";
import { listMarket, marketContent } from "./market.js";
import { rateLimit, bump } from "./util.js";

const str = (d) => ({ type: "string", description: d });
const TOOLS = [
  { name: "list_agents", description: "List the DAVRO expert agents (id, discipline, what each one does).", inputSchema: { type: "object", properties: {} } },
  { name: "get_agent", description: "Get the full instructions (SKILL.md) of a DAVRO agent, to follow them for the current task.", inputSchema: { type: "object", properties: { id: str("Agent id from list_agents, for example ui-ux, security, solana") }, required: ["id"] } },
  { name: "audit_page", description: "Audit a public web page: accessibility, responsive setup, structure, SEO basics and weight. Returns a score out of 100 and every issue with its fix.", inputSchema: { type: "object", properties: { url: str("Public URL of the page") }, required: ["url"] } },
  { name: "solana_account", description: "Read a Solana mainnet account: owner program, SOL balance, executable or not, data size, and for a token mint its supply, decimals, mint and freeze authorities.", inputSchema: { type: "object", properties: { address: str("Base58 Solana address") }, required: ["address"] } },
  { name: "search_market", description: "Search community skills on the DAVRO marketplace (name, price in SOL, creator). Free skills can be read with get_market_skill.", inputSchema: { type: "object", properties: { query: str("Words to search, empty for all") } } },
  { name: "get_market_skill", description: "Read a free community skill from the DAVRO marketplace by slug. Paid skills need the install command from davro.xyz.", inputSchema: { type: "object", properties: { slug: str("Listing slug") }, required: ["slug"] } },
];

async function runTool(env, name, a = {}) {
  switch (name) {
    case "list_agents": return AGENTS.map((x) => `${x.id} | ${x.name} (${x.discipline}) | ${x.desc}`).join("\n");
    case "get_agent": { const x = AGENT[String(a.id || "").toLowerCase()]; if (!x) throw new Error("unknown agent, call list_agents"); await bump(env, "n:mcp:" + x.id); return skillMd(x); }
    case "audit_page": { const r = await audit(a.url); await bump(env, "n:audits"); return auditText(r); }
    case "solana_account": return accountText(await accountInfo(env, String(a.address || "").trim()));
    case "search_market": {
      const l = await listMarket(env, String(a.query || ""));
      return l.length ? l.slice(0, 40).map((x) => `${x.slug} | ${x.name} | ${x.cat} | ${x.price ? x.price + " SOL" : "free"} | by ${x.seller}${x.holder ? " (holder)" : ""} | ${x.desc}`).join("\n") : "No community skill matches.";
    }
    case "get_market_skill": {
      const r = await marketContent(env, String(a.slug || ""), "");
      if (!r) throw new Error("listing not found");
      if (r.denied) return `${r.listing.name} costs ${r.listing.price} SOL. Buy it on https://davro.xyz/#market to get its install command.`;
      return r.content;
    }
  }
  throw new Error("unknown tool " + name);
}

const H = { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version" };
const out = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: H });
const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
const err = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

async function handle(env, m) {
  const id = m.id ?? null;
  switch (m.method) {
    case "initialize":
      return ok(id, { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: { name: "davro", title: "DAVRO", version: "1.0.0" }, instructions: "DAVRO expert agents. Call list_agents, then get_agent with the id that fits the task and follow its instructions. audit_page checks a live page, solana_account reads mainnet accounts." });
    case "ping": return ok(id, {});
    case "tools/list": return ok(id, { tools: TOOLS });
    case "tools/call":
      try { return ok(id, { content: [{ type: "text", text: await runTool(env, m.params?.name, m.params?.arguments || {}) }] }); }
      catch (e) { return ok(id, { content: [{ type: "text", text: "Error: " + String(e.message || e) }], isError: true }); }
    case "prompts/list": return ok(id, { prompts: AGENTS.map((x) => ({ name: "davro-" + x.id, title: "DAVRO " + x.name, description: x.desc })) });
    case "prompts/get": {
      const x = AGENT[String(m.params?.name || "").replace(/^davro-/, "")];
      if (!x) return err(id, -32602, "unknown prompt");
      return ok(id, { description: x.desc, messages: [{ role: "user", content: { type: "text", text: x.body } }] });
    }
    case "resources/list": return ok(id, { resources: [] });
  }
  if (m.method?.startsWith("notifications/")) return null;
  return err(id, -32601, "method not found: " + m.method);
}

export async function mcp(req, env) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: H });
  if (req.method === "GET") return new Response("DAVRO MCP server. Use POST (Streamable HTTP). Claude Code: claude mcp add --transport http davro https://davro.xyz/mcp", { status: 405, headers: { ...H, "content-type": "text/plain", allow: "POST" } });
  if (req.method === "DELETE") return new Response(null, { status: 204, headers: H });
  if (req.method !== "POST") return out(err(null, -32600, "POST only"), 405);
  if (!(await rateLimit(env, req, "mcp", 120))) return out(err(null, -32000, "rate limited, slow down"), 429);
  let body; try { body = await req.json(); } catch { return out(err(null, -32700, "parse error"), 400); }
  if (Array.isArray(body)) {
    const res = (await Promise.all(body.map((m) => handle(env, m)))).filter(Boolean);
    return res.length ? out(res) : new Response(null, { status: 202, headers: H });
  }
  const r = await handle(env, body);
  return r ? out(r) : new Response(null, { status: 202, headers: H });
}
