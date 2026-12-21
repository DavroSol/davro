<p align="center"><img src="docs/banner.png" alt="DAVRO" width="100%"></p>

# DAVRO

[![CI](https://github.com/DavroSol/davro/actions/workflows/ci.yml/badge.svg)](https://github.com/DavroSol/davro/actions/workflows/ci.yml)
[![Live check](https://github.com/DavroSol/davro/actions/workflows/live.yml/badge.svg)](https://github.com/DavroSol/davro/actions/workflows/live.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)

Expert agents for the tools you already build in.

DAVRO installs specialist agents into **Claude Code, Cursor, Codex and VS Code** with one command, serves them through a hosted **MCP server**, and runs a **Solana marketplace** where creators sell their own skills and get paid in SOL, straight to their wallet.

Live at [davro.xyz](https://davro.xyz).

## Install an agent

macOS / Linux, from the root of your project:

```sh
curl -fsSL https://davro.xyz/i/ui-ux | sh
```

Windows (PowerShell):

```powershell
irm https://davro.xyz/i/ui-ux.ps1 | iex
```

One command writes the same skill in three places:

| Tool | File |
| --- | --- |
| Claude Code | `.claude/skills/davro-<id>/SKILL.md` |
| Cursor | `.cursor/rules/davro-<id>.mdc` |
| Codex, VS Code and other agents | a marked block in `AGENTS.md` |

If the Claude Code CLI is installed, the DAVRO MCP server is registered too.
Run the command again to update. To remove:

```sh
curl -fsSL https://davro.xyz/i/ui-ux | sh -s remove
```

```powershell
$env:DAVRO_REMOVE=1; irm https://davro.xyz/i/ui-ux.ps1 | iex
```

Only DAVRO files and the DAVRO block in `AGENTS.md` are touched.

## The agents

| Id | Agent | What it does |
| --- | --- | --- |
| `ui-ux` | UI/UX | Audits accessibility, layout and responsive behaviour, then fixes them with a token based design system and accessible components. |
| `motion` | Motion | Adds purposeful motion: transitions, scroll choreography and micro-interactions that stay smooth at 60 fps and respect reduced motion. |
| `brand` | Brand | Builds a brand from a one-line brief: positioning, name checks, logo directions, colour, type and a usable brand sheet. |
| `3d` | 3D Generation | Text-to-3D, image-to-3D and texturing through your own Meshy account, exports GLB, FBX, OBJ, USDZ and STL, and inspects meshes before you ship them. |
| `games` | Games | Designs and builds browser games: game loop, input, physics, juice and balancing, in plain canvas, Phaser or three.js. |
| `video` | Video | Cuts, captions and encodes video from the command line with FFmpeg: edits on the beat, subtitles, formats for every platform. |
| `backend` | Backend | Designs APIs, data models and workers that stay simple: validation, auth, rate limits, background jobs and clear errors. |
| `security` | Security | Reviews code like an attacker: injection, auth flaws, secrets, unsafe dependencies and on-chain pitfalls, with a fix for every finding. |
| `qa` | QA | Writes the tests that catch real bugs: unit, integration and end-to-end with Playwright, plus a bug report format people can act on. |
| `performance` | Performance | Makes sites and apps fast: Core Web Vitals, bundle size, images, caching and server time, measured before and after. |
| `data` | Data | Cleans, analyses and charts data with Python or SQL, and explains what the numbers say in plain words. |
| `solana` | Solana | Builds and reviews Solana programs and dApps: Anchor programs, PDAs, SPL tokens, wallet flows and transaction checks. |


Every agent is plain Markdown in [`agents/`](agents). Read them, fork them, or copy them by hand.

## MCP server

One hosted endpoint, no key, Streamable HTTP:

```
https://davro.xyz/mcp
```

Claude Code:

```sh
claude mcp add --transport http davro https://davro.xyz/mcp
```

Cursor (`.cursor/mcp.json`):

```json
{ "mcpServers": { "davro": { "url": "https://davro.xyz/mcp" } } }
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.davro]
url = "https://davro.xyz/mcp"
```

VS Code (`.vscode/mcp.json`):

```json
{ "servers": { "davro": { "type": "http", "url": "https://davro.xyz/mcp" } } }
```

### Tools

| Tool | What it returns |
| --- | --- |
| `list_agents` | The twelve agents and what each one does |
| `get_agent` | The full instructions of one agent |
| `audit_page` | A score out of 100 for a public page (accessibility, responsive setup, structure, SEO basics, weight) with a fix for every issue |
| `solana_account` | Owner program, SOL balance, executable flag, data size, and for a mint its supply, decimals, mint and freeze authorities |
| `search_market` | Community skills with price and creator |
| `get_market_skill` | The content of a free community skill |

Each agent is also exposed as an MCP prompt named `davro-<id>`.

## Marketplace

- **Publish**: write a skill in Markdown, set a price from 0 to 50 SOL, sign the listing with your Solana wallet. The signature proves ownership; the same wallet can update or unlist it.
- **Buy**: the buyer's wallet sends SOL directly to the creator's wallet. The server reads the transaction on Solana mainnet (`getTransaction`, `jsonParsed`), checks sender, receiver, amount, age, and that the signature was never used before, then issues a personal install key.
- **Install**: `curl -fsSL "https://davro.xyz/i/m/<slug>?k=<key>" | sh`. Paid skills are never served without a valid key.

DAVRO never holds funds and takes no cut.

## Holder access

Wallets holding at least `HOLD_MIN` of the DAVRO token (1,000,000 by default) get more out of the platform:

| | Open | Holder |
| --- | --- | --- |
| Workshop | 4 builds per minute, shared daily capacity | 10 builds per minute, 40 a day of your own |
| Inspection | 8 audits per minute | 30 audits per minute |
| Market | standard listing | Holder badge, listed first |

The wallet signs a free message (`DAVRO holder`, wallet, timestamp). The Worker verifies the ed25519 signature, reads the balance on Solana mainnet (`getTokenAccountsByOwner` filtered by the mint, `jsonParsed`) and returns a 24 hour session token sent as the `x-davro-holder` header. Balances are cached for 10 minutes and read again after that, so access follows the wallet. Nothing is locked, staked or transferred.

The mint is the `CA` variable in `wrangler.toml`. While it is empty, holder verification is closed.

## Also on davro.xyz

- **Inspection**: the `audit_page` tool with a web interface.
- **Workshop**: pick an agent, describe a page, and it writes a complete single-file HTML page, then keeps editing it with every new instruction. Runs on Cloudflare Workers AI.

## HTTP API

| Route | Description |
| --- | --- |
| `GET /i/<id>` / `GET /i/<id>.ps1` | Installer for an agent |
| `GET /raw/<id>/SKILL.md` | Raw skill (also `cursor.mdc`, `agents.md`) |
| `GET /api/agents` | Agents with install counts |
| `POST /api/audit` | `{ "url": "..." }` |
| `POST /api/build` | `{ "prompt": "...", "agent": "ui-ux", "html": "" }` |
| `GET /api/market` | Listings (`?q=` to search) |
| `POST /api/market/publish` | Signed listing |
| `POST /api/market/buy` | `{ "slug", "buyer", "tx" }` |
| `POST /api/market/license` | Recover a key by signing with the buyer wallet |
| `GET /api/holder/config` | Token mint, holder minimum and limits |
| `POST /api/holder/verify` | `{ "wallet", "sig", "ts" }`, returns a holder session token |
| `GET /api/holder/session` | Status of the `x-davro-holder` session |
| `GET /llms.txt` | Machine readable summary |

## Development

```sh
npm install
npm run dev     # local Worker on http://localhost:8787
npm test        # 27 tests: unit + the Worker running locally
npm run smoke   # checks a live deployment (default https://davro.xyz)
```

The tests cover base58 and ed25519 signature checks, skill rendering, a real install / update / remove run of the shell installer, PowerShell installer rules, the payment check against recorded Solana transactions, the MCP protocol, and the whole marketplace flow with real wallet signatures, and the holder balance check. CI runs them on every push, plus `shellcheck` on the generated installer. A scheduled job checks davro.xyz every six hours.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the request flow, the payment check and the KV layout.

## Run your own

DAVRO is a single Cloudflare Worker with static assets, one KV namespace and Workers AI.

```sh
npm install
npx wrangler kv namespace create DAVRO_DB   # put the id in wrangler.toml
npx wrangler secret put SOL_RPC             # optional private Solana RPC URL
npx wrangler deploy
```

Without `SOL_RPC` the Worker falls back to public Solana RPC endpoints.

```
src/
  index.js     routes
  agents.js    the twelve agents
  install.js   sh and PowerShell installers
  mcp.js       MCP server
  audit.js     page audit (HTMLRewriter)
  build.js     Workshop (Workers AI)
  market.js    marketplace
  holder.js    holder access (token balance on Solana)
  sol.js       Solana RPC and payment check
  util.js      base58, ed25519 verification, rate limits
public/        the site
agents/        every agent as a SKILL.md
test/          unit and integration tests
scripts/       smoke check for a live deployment
docs/          architecture
```

## Security

Report vulnerabilities privately, see [SECURITY.md](SECURITY.md). DAVRO never sends DMs, never asks for a seed phrase or a private key, and never asks you to sign anything outside davro.xyz. Listing and key recovery use a free message signature, not a transaction.

## License

MIT
