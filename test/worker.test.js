// Integration tests: runs the real Worker locally (wrangler, local KV) and calls it over HTTP.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { unstable_dev } from "wrangler";
import { b58encode } from "../src/util.js";

let w, base;
before(async () => {
  w = await unstable_dev("src/index.js", { config: "wrangler.toml", local: true, persist: false, experimental: { disableExperimentalWarning: true }, logLevel: "error" });
  base = `http://${w.address}:${w.port}`;
});
after(async () => { await w?.stop(); });

const get = (p) => fetch(base + p);
const post = (p, b) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const rpc = async (method, params, id = 1) => (await post("/mcp", { jsonrpc: "2.0", id, method, params })).json();

test("agents API lists twelve agents", async () => {
  const j = await (await get("/api/agents")).json();
  assert.equal(j.agents.length, 12);
  assert.ok(j.agents.every((a) => a.id && a.name && a.desc && typeof a.installs === "number"));
});

test("installers and raw skills are served", async () => {
  const sh = await get("/i/solana");
  assert.equal(sh.status, 200);
  assert.match(await sh.text(), /^#!\/bin\/sh/);
  assert.match(await (await get("/i/solana.ps1")).text(), /Invoke-WebRequest/);
  assert.match(await (await get("/raw/solana/SKILL.md")).text(), /^---\nname: davro-solana\n/);
  assert.match(await (await get("/raw/solana/cursor.mdc")).text(), /alwaysApply: false/);
  assert.match(await (await get("/raw/solana/agents.md")).text(), /<!-- davro:solana -->/);
  assert.equal((await get("/i/nope")).status, 404);
  const counts = await (await get("/api/agents")).json();
  assert.ok(counts.agents.find((a) => a.id === "solana").installs >= 2);
});

test("MCP: initialize, tools, prompts, errors", async () => {
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.result.serverInfo.name, "davro");
  assert.equal(init.result.protocolVersion, "2025-06-18");
  const note = await post("/mcp", { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(note.status, 202);
  const tools = await rpc("tools/list");
  assert.deepEqual(tools.result.tools.map((t) => t.name), ["list_agents", "get_agent", "audit_page", "solana_account", "search_market", "get_market_skill"]);
  const ag = await rpc("tools/call", { name: "get_agent", arguments: { id: "security" } });
  assert.match(ag.result.content[0].text, /name: davro-security/);
  const bad = await rpc("tools/call", { name: "get_agent", arguments: { id: "nope" } });
  assert.equal(bad.result.isError, true);
  const blocked = await rpc("tools/call", { name: "audit_page", arguments: { url: "http://127.0.0.1" } });
  assert.match(blocked.result.content[0].text, /only public websites/);
  const prompts = await rpc("prompts/list");
  assert.equal(prompts.result.prompts.length, 12);
  assert.equal((await rpc("nope/method")).error.code, -32601);
  assert.equal((await get("/mcp")).status, 405);
});

test("marketplace: signed publish, paid gating, key recovery, unlist", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const wallet = b58encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  const sign = (m) => b58encode(crypto.sign(null, Buffer.from(m), privateKey));
  const content = "# Test skill\n\n" + "Refactor with tests first and explain trade offs. ".repeat(8);
  const hash = crypto.createHash("sha256").update(content).digest("hex");
  const slug = "test-skill", price = 0.05, ts = String(Date.now());
  const { message } = await (await get(`/api/messages?type=publish&slug=${slug}&price=${price}&hash=${hash}&ts=${ts}`)).json();
  const body = { slug, name: "Test Skill", desc: "A paid listing used by the test suite.", cat: "Testing", price, content, wallet, ts };

  const ok = await post("/api/market/publish", { ...body, sig: sign(message) });
  assert.equal(ok.status, 200, await ok.clone().text());
  const again = await post("/api/market/publish", { ...body, sig: sign(message) });
  assert.equal(again.status, 429); // one publish per minute and per IP, checked before anything else

  const list = await (await get("/api/market")).json();
  assert.equal(list.listings[0].slug, slug);
  const detail = await (await get("/api/market/" + slug)).json();
  assert.equal(detail.content, undefined); // paid content is never exposed
  assert.equal((await get("/i/m/" + slug)).status, 403);
  assert.equal((await get(`/raw/m/${slug}/SKILL.md`)).status, 403);

  const fake = await post("/api/market/buy", { slug, buyer: wallet, tx: "x" });
  assert.equal(fake.status, 400);

  const t2 = String(Date.now());
  assert.equal((await post("/api/market/license", { slug, wallet, sig: sign("forged"), ts: t2 })).status, 401);
  const lm = (await (await get(`/api/messages?type=license&slug=${slug}&ts=${t2}`)).json()).message;
  const lic = await (await post("/api/market/license", { slug, wallet, sig: sign(lm), ts: t2 })).json();
  assert.match(lic.key, /^[0-9a-f]{40}$/);
  assert.equal((await get(`/i/m/${slug}?k=${lic.key}`)).status, 200);
  assert.match(await (await get(`/raw/m/${slug}/SKILL.md?k=${lic.key}`)).text(), /Refactor with tests first/);
  assert.equal((await get(`/i/m/${slug}?k=${"0".repeat(40)}`)).status, 403);

  const t3 = String(Date.now());
  const um = (await (await get(`/api/messages?type=unlist&slug=${slug}&ts=${t3}`)).json()).message;
  assert.equal((await post("/api/market/unlist", { slug, sig: sign("x"), ts: t3 })).status, 401);
  assert.equal((await post("/api/market/unlist", { slug, sig: sign(um), ts: t3 })).status, 200);
  assert.equal((await get("/api/market/" + slug)).status, 404);
});

test("ops route is locked without the key", async () => {
  assert.equal((await get("/api/ops/checktx?sig=x")).status, 403);
});

test("holder access stays closed until the token contract is set", async () => {
  const c = await (await get("/api/holder/config")).json();
  assert.equal(c.live, false);
  assert.equal(c.min, 1_000_000);
  assert.equal(c.limits.holder.buildPerDay, 40);
  assert.equal((await post("/api/holder/verify", { wallet: "x", sig: "x", ts: Date.now() })).status, 409);
  const s = await (await fetch(base + "/api/holder/session", { headers: { "x-davro-holder": "a".repeat(40) } })).json();
  assert.equal(s.holder, false);
});

test("site and llms.txt are served", async () => {
  const html = await (await get("/")).text();
  assert.match(html, /<title>DAVRO/);
  assert.match(await (await get("/llms.txt")).text(), /claude mcp add --transport http davro/);
});
