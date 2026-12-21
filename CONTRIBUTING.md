# Contributing

## Setup

```sh
npm install
npm run dev        # http://localhost:8787
npm test           # unit tests + the Worker running locally
```

Node 20 or later. No Cloudflare account is needed to run the tests.

## Adding or improving an agent

Agents live in `src/agents.js`. `agents/<id>/SKILL.md` is generated from it, so edit the source and regenerate:

```sh
node --input-type=module -e 'import { AGENTS, skillMd } from "./src/agents.js"; import fs from "node:fs"; for (const a of AGENTS) { fs.mkdirSync(`agents/${a.id}`, { recursive: true }); fs.writeFileSync(`agents/${a.id}/SKILL.md`, skillMd(a)); }'
```

A good agent says when to use it, gives a workflow in numbered steps, lists the rules that are easy to forget, and says what the output looks like. Keep it tool agnostic: it must work in Claude Code, Cursor and Codex.

## Pull requests

- One change per pull request.
- `npm test` passes.
- New routes come with a test in `test/worker.test.js`.
