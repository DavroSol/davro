// Unit tests for the pure modules. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { b58encode, b58decode, isAddr, verifySol, sha256hex, clean } from "../src/util.js";
import { AGENTS, AGENT, skillMd, cursorMdc, agentsBlock } from "../src/agents.js";
import { shScript, psScript } from "../src/install.js";
import { extractHtml } from "../src/build.js";
import { normUrl } from "../src/audit.js";
import { publishMsg, unlistMsg, licenseMsg, CATS } from "../src/market.js";
import { checkTransfer } from "../src/sol.js";
import { holderMsg, sumBalance, isHolder, mintOf, minOf } from "../src/holder.js";

const keypair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { wallet: b58encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32)), sign: (m) => b58encode(crypto.sign(null, Buffer.from(m), privateKey)) };
};

test("base58 round trip, leading zeros kept", () => {
  for (const bytes of [new Uint8Array([0, 0, 1, 2, 255]), crypto.randomBytes(32), new Uint8Array(32)]) {
    assert.deepEqual(b58decode(b58encode(bytes)), new Uint8Array(bytes));
  }
  assert.equal(b58encode(new Uint8Array(32)), "11111111111111111111111111111111");
  assert.throws(() => b58decode("0OIl"));
});

test("isAddr accepts 32 byte keys only", () => {
  assert.ok(isAddr("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"));
  assert.ok(isAddr("11111111111111111111111111111111"));
  assert.ok(!isAddr("abc"));
  assert.ok(!isAddr("0x0bd7d308f8e1639fab988df18a8011f41eacad73"));
  assert.ok(!isAddr(null));
});

test("verifySol checks ed25519 wallet signatures", async () => {
  const k = keypair(), other = keypair();
  const sig = k.sign("DAVRO publish\nslug: x");
  assert.equal(await verifySol(k.wallet, "DAVRO publish\nslug: x", sig), true);
  assert.equal(await verifySol(k.wallet, "DAVRO publish\nslug: y", sig), false);
  assert.equal(await verifySol(other.wallet, "DAVRO publish\nslug: x", sig), false);
  assert.equal(await verifySol(k.wallet, "x", "not-a-signature"), false);
});

test("sha256hex matches the known vector", async () => {
  assert.equal(await sha256hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("clean strips control characters and caps length", () => {
  assert.equal(clean("a\u0000b\u0007c  ", 10), "abc");
  assert.equal(clean("x".repeat(50), 8).length, 8);
  assert.equal(clean(undefined, 5), "");
});

test("twelve agents with unique ids and full instructions", () => {
  assert.equal(AGENTS.length, 12);
  assert.equal(new Set(AGENTS.map((a) => a.id)).size, 12);
  for (const a of AGENTS) {
    assert.match(a.id, /^[a-z0-9-]+$/);
    assert.ok(a.desc.length > 40, a.id + " description");
    assert.ok(a.body.length > 600, a.id + " body");
    assert.match(a.body, /^# DAVRO /);
    assert.match(a.body, /^## /m);
    assert.equal(AGENT[a.id], a);
  }
});

test("SKILL.md and .mdc frontmatter is valid and quoted", () => {
  for (const a of AGENTS) {
    const s = skillMd(a);
    const fm = s.match(/^---\nname: (.+)\ndescription: (.+)\n---\n/);
    assert.ok(fm, a.id);
    assert.equal(fm[1], "davro-" + a.id);
    assert.equal(JSON.parse(fm[2]), a.desc); // description is a quoted YAML scalar, safe with colons
    const c = cursorMdc(a);
    assert.match(c, /^---\ndescription: ".+"\nalwaysApply: false\n---\n/);
  }
});

test("AGENTS.md block is fenced by matching markers", () => {
  const b = agentsBlock(AGENT.security);
  assert.ok(b.startsWith("<!-- davro:security -->\n"));
  assert.ok(b.trimEnd().endsWith("<!-- /davro:security -->"));
});

const opts = { origin: "https://davro.xyz", id: "davro-ui-ux", raw: "https://davro.xyz/raw/ui-ux", tag: "davro:ui-ux", label: "UI/UX agent" };

test("sh installer is valid POSIX shell", () => {
  const r = spawnSync("sh", ["-n"], { input: shScript(opts) });
  assert.equal(r.status, 0, String(r.stderr));
  const s = shScript({ ...opts, q: "?k=abc" });
  assert.match(s, /Q="\?k=abc"/);
  assert.match(s, /\.claude\/skills\/\$ID/);
  assert.match(s, /\.cursor\/rules\/\$ID\.mdc/);
  assert.match(s, /= "remove"/);
});

test("sh installer installs, updates and removes in a real folder", () => {
  // curl is replaced by a stub that serves fixed files, so the test needs no network
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "davro-"));
  const fix = path.join(root, "fix"), bin = path.join(root, "bin"), proj = path.join(root, "p");
  for (const d of [fix, bin, proj]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(fix, "SKILL.md"), "---\nname: davro-ui-ux\n---\nskill\n");
  fs.writeFileSync(path.join(fix, "cursor.mdc"), "---\nalwaysApply: false\n---\nskill\n");
  fs.writeFileSync(path.join(fix, "agents.md"), "<!-- davro:ui-ux -->\nbody\n<!-- /davro:ui-ux -->\n");
  fs.writeFileSync(path.join(proj, "AGENTS.md"), "# My project\n");
  fs.writeFileSync(path.join(bin, "curl"), `#!/bin/sh\nout=""; url=""\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -*) shift;; *) url="$1"; shift;; esac; done\nf="${fix}/$(basename "\${url%%\\?*}")"\nif [ -n "$out" ]; then cat "$f" > "$out"; else cat "$f"; fi\n`, { mode: 0o755 });
  const run = (...args) => spawnSync("sh", ["-s", "--", ...args], { cwd: proj, input: shScript(opts), env: { PATH: `${bin}:/usr/bin:/bin` } });
  const read = (f) => fs.readFileSync(path.join(proj, f), "utf8");
  let r = run(); assert.equal(r.status, 0, String(r.stderr));
  r = run(); assert.equal(r.status, 0, String(r.stderr)); // second run updates without duplicating
  assert.match(read(".claude/skills/davro-ui-ux/SKILL.md"), /name: davro-ui-ux/);
  assert.match(read(".cursor/rules/davro-ui-ux.mdc"), /skill/);
  assert.equal(read("AGENTS.md").split("<!-- davro:ui-ux -->").length - 1, 1);
  assert.ok(read("AGENTS.md").startsWith("# My project"));
  r = run("remove"); assert.equal(r.status, 0, String(r.stderr));
  assert.equal(fs.existsSync(path.join(proj, ".claude/skills/davro-ui-ux")), false);
  assert.equal(read("AGENTS.md"), "# My project\n");
  fs.rmSync(root, { recursive: true, force: true });
});

test("PowerShell installer supports remove and keeps the key", () => {
  const p = psScript({ ...opts, q: "?k=abc" });
  assert.match(p, /\$env:DAVRO_REMOVE -eq "1"/);
  assert.match(p, /\$Q = "\?k=abc"/);
  assert.ok(!/\bexit\b/.test(p), "exit would close the user's PowerShell window");
});

test("extractHtml pulls the document out of model output", () => {
  assert.equal(extractHtml("Sure!\n```html\n<!DOCTYPE html><html><body>x</body></html>\n```\nDone"), "<!DOCTYPE html><html><body>x</body></html>");
  assert.equal(extractHtml("text before <!DOCTYPE html><html></html> trailing"), "<!DOCTYPE html><html></html>");
});

test("normUrl adds https and refuses private hosts", () => {
  assert.equal(normUrl("example.com"), "https://example.com/");
  for (const u of ["localhost", "http://127.0.0.1", "10.0.0.2", "192.168.1.1", "172.20.0.1", "printer.local", ""]) assert.throws(() => normUrl(u), u);
});

test("wallet messages are stable", () => {
  assert.equal(publishMsg("a-b", 0.5, "ff", "1"), "DAVRO publish\nslug: a-b\nprice: 0.5\nhash: ff\nts: 1");
  assert.equal(unlistMsg("a-b", "1"), "DAVRO unlist\nslug: a-b\nts: 1");
  assert.equal(licenseMsg("a-b", "1"), "DAVRO license\nslug: a-b\nts: 1");
  assert.ok(CATS.includes("Other"));
});

// checkTransfer against recorded jsonParsed transactions
const BUYER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", SELLER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const tx = ({ lamports = 50_000_000, from = BUYER, to = SELLER, err = null, age = 60, inner = false } = {}) => {
  const ix = { program: "system", programId: "11111111111111111111111111111111", parsed: { type: "transfer", info: { source: from, destination: to, lamports } } };
  return { blockTime: Math.floor(Date.now() / 1000) - age, meta: { err, innerInstructions: inner ? [{ index: 0, instructions: [ix] }] : [] }, transaction: { message: { instructions: inner ? [] : [ix] } } };
};
const withRpc = async (result, fn) => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
  try { return await fn(); } finally { globalThis.fetch = real; }
};

test("checkTransfer accepts the exact payment", async () => {
  const r = await withRpc(tx(), () => checkTransfer({}, "sig", BUYER, SELLER, 50_000_000));
  assert.equal(r.ok, true);
  assert.equal(r.paid, 50_000_000);
});
test("checkTransfer counts transfers made by another program (inner instructions)", async () => {
  assert.equal((await withRpc(tx({ inner: true }), () => checkTransfer({}, "sig", BUYER, SELLER, 50_000_000))).ok, true);
});
test("checkTransfer refuses short, failed, old, misdirected and missing payments", async () => {
  assert.equal((await withRpc(tx({ lamports: 49_999_999 }), () => checkTransfer({}, "s", BUYER, SELLER, 50_000_000))).ok, false);
  assert.equal((await withRpc(tx({ err: { InstructionError: [0, "Custom"] } }), () => checkTransfer({}, "s", BUYER, SELLER, 1))).ok, false);
  assert.equal((await withRpc(tx({ age: 7200 }), () => checkTransfer({}, "s", BUYER, SELLER, 1))).ok, false);
  assert.equal((await withRpc(tx({ to: BUYER }), () => checkTransfer({}, "s", BUYER, SELLER, 1))).ok, false);
  const pending = await withRpc(null, () => checkTransfer({}, "s", BUYER, SELLER, 1));
  assert.equal(pending.ok, false);
  assert.equal(pending.pending, true);
});

// holder access
const MINT = "So11111111111111111111111111111111111111112";
const memKV = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, m }; };
const accounts = (...amounts) => ({ value: amounts.map((a) => ({ account: { data: { parsed: { info: { tokenAmount: { amount: String(a), decimals: 6 } } } } } })) });

test("holder message and config", () => {
  assert.equal(holderMsg(BUYER, "1"), `DAVRO holder\nwallet: ${BUYER}\nts: 1`);
  assert.equal(mintOf({ CA: "" }), "");
  assert.equal(mintOf({ CA: "not-a-mint" }), "");
  assert.equal(mintOf({ CA: MINT }), MINT);
  assert.equal(minOf({}), 1_000_000);
  assert.equal(minOf({ HOLD_MIN: "250000" }), 250_000);
});
test("sumBalance adds every token account of the mint", () => {
  assert.equal(sumBalance(accounts(1_500_000_000_000, 500_000_000_000)), 2_000_000);
  assert.equal(sumBalance({ value: [] }), 0);
  assert.equal(sumBalance(null), 0);
});
test("isHolder reads the balance on chain and compares it to the minimum", async () => {
  const env = { CA: MINT, HOLD_MIN: "1000000" };
  assert.equal(await withRpc(accounts(1_000_000_000_000), () => isHolder({ ...env, DB: memKV() }, BUYER)), true);
  assert.equal(await withRpc(accounts(999_999_000_000), () => isHolder({ ...env, DB: memKV() }, BUYER)), false);
  assert.equal(await isHolder({ CA: "", DB: memKV() }, BUYER), false);
  const db = memKV();
  await withRpc(accounts(2_000_000_000_000), () => isHolder({ ...env, DB: db }, BUYER));
  assert.equal(db.m.get("hb:" + BUYER), "2000000", "balance is cached");
});
