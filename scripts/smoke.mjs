// Checks the public endpoints of a running DAVRO deployment.
// Usage: node scripts/smoke.mjs [https://davro.xyz]
const base = (process.argv[2] || "https://davro.xyz").replace(/\/$/, "");
let fails = 0;
const check = (name, ok, info = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${info ? "  " + info : ""}`); if (!ok) fails++; };
const get = (p) => fetch(base + p);
const post = (p, b) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });

const status = await (await get("/api/status")).json();
check("status", status.ok === true, `solana rpc ${status.solanaRpc}`);
check("agents", (await (await get("/api/agents")).json()).agents.length === 12);
check("installer sh", (await (await get("/i/ui-ux")).text()).startsWith("#!/bin/sh"));
check("installer ps1", (await get("/i/ui-ux.ps1")).status === 200);
check("raw skill", (await (await get("/raw/ui-ux/SKILL.md")).text()).includes("name: davro-ui-ux"));
const init = await (await post("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } })).json();
check("mcp initialize", init.result?.serverInfo?.name === "davro");
const tools = await (await post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
check("mcp tools", tools.result?.tools?.length === 6);
const usdc = await (await post("/mcp", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "solana_account", arguments: { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" } } })).json();
check("solana_account (USDC mint)", /decimals 6/.test(usdc.result?.content?.[0]?.text || ""));
const audit = await (await post("/api/audit", { url: "example.com" })).json();
check("audit", typeof audit.score === "number", `example.com scored ${audit.score}`);
check("market", (await get("/api/market")).status === 200);
check("blockhash", !!(await (await get("/api/blockhash")).json()).blockhash);

console.log(fails ? `\n${fails} check(s) failed` : "\nall checks passed");
process.exit(fails ? 1 : 0);
