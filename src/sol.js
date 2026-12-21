// Solana RPC: private RPC first (secret SOL_RPC), then public fallbacks.
import { isAddr } from "./util.js";

const PUBLIC = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"];
export async function solRpc(env, method, params) {
  const urls = [env.SOL_RPC, ...PUBLIC].filter(Boolean);
  let last = "rpc unavailable";
  for (const u of urls) {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        if (r.status === 429) { await new Promise((x) => setTimeout(x, 400 * (i + 1))); continue; }
        if (!r.ok) { last = "rpc " + r.status; break; }
        const j = await r.json();
        if (j.error) throw Object.assign(new Error(j.error.message || "rpc error"), { rpc: true });
        return j.result;
      } catch (e) { if (e.rpc) throw e; last = String(e.message || e); break; }
    }
  }
  throw new Error(last);
}

const KNOWN = {
  "11111111111111111111111111111111": "System Program",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "SPL Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "Token-2022",
  BPFLoaderUpgradeab1e11111111111111111111111: "BPF Upgradeable Loader",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token Account",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "pump.fun",
};

export async function accountInfo(env, address) {
  if (!isAddr(address)) throw new Error("not a valid Solana address");
  const r = await solRpc(env, "getAccountInfo", [address, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const v = r?.value;
  if (!v) return { address, exists: false };
  const out = { address, exists: true, owner: v.owner, ownerName: KNOWN[v.owner] || null, lamports: v.lamports, sol: v.lamports / 1e9, executable: v.executable, space: v.space ?? null };
  const p = v.data?.parsed;
  if (p?.type === "mint") {
    const i = p.info;
    out.mint = { supply: i.supply, decimals: i.decimals, uiSupply: Number(i.supply) / 10 ** i.decimals, mintAuthority: i.mintAuthority, freezeAuthority: i.freezeAuthority };
  } else if (p?.type === "account") {
    const i = p.info;
    out.tokenAccount = { mint: i.mint, owner: i.owner, amount: i.tokenAmount?.uiAmountString };
  } else if (p?.type === "program") {
    out.programData = p.info?.programData || null;
  }
  return out;
}

export const accountText = (a) => {
  if (!a.exists) return `${a.address}: no account on mainnet (never funded or closed).`;
  const l = [`Address: ${a.address}`, `Owner program: ${a.owner}${a.ownerName ? " (" + a.ownerName + ")" : ""}`, `Balance: ${a.sol} SOL`, `Executable: ${a.executable ? "yes (program)" : "no"}`, `Data size: ${a.space ?? "n/a"} bytes`];
  if (a.mint) l.push(`Mint: supply ${a.mint.uiSupply} (decimals ${a.mint.decimals}), mint authority ${a.mint.mintAuthority || "none (fixed supply)"}, freeze authority ${a.mint.freezeAuthority || "none"}`);
  if (a.tokenAccount) l.push(`Token account: holds ${a.tokenAccount.amount} of mint ${a.tokenAccount.mint}, owned by ${a.tokenAccount.owner}`);
  if (a.programData) l.push(`Program data account: ${a.programData}`);
  return l.join("\n");
};

// Checks that `sig` is a confirmed SOL transfer from `from` to `to` of at least `lamports`, made in the last `maxAge` seconds.
export async function checkTransfer(env, sig, from, to, lamports, maxAge = 3600) {
  const tx = await solRpc(env, "getTransaction", [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  if (!tx) return { ok: false, pending: true, why: "transaction not found yet" };
  if (tx.meta?.err) return { ok: false, why: "transaction failed on chain" };
  if (tx.blockTime && Date.now() / 1000 - tx.blockTime > maxAge) return { ok: false, why: "transaction is too old" };
  const ixs = [...(tx.transaction?.message?.instructions || []), ...((tx.meta?.innerInstructions || []).flatMap((x) => x.instructions))];
  let paid = 0;
  for (const ix of ixs) {
    const p = ix.parsed;
    if (ix.program === "system" && p?.type === "transfer" && p.info?.source === from && p.info?.destination === to) paid += Number(p.info.lamports || 0);
  }
  if (paid < lamports) return { ok: false, why: `transfer of ${lamports / 1e9} SOL from buyer to creator not found in this transaction` };
  return { ok: true, paid };
}
