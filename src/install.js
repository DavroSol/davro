// Installer scripts. One command writes the skill where Claude Code, Cursor and Codex look for it,
// and registers the DAVRO MCP server in Claude Code when its CLI is present.

export function shScript({ origin, id, raw, q = "", tag, label }) {
  return `#!/bin/sh
# DAVRO installer: ${label}
# Writes .claude/skills/${id}/SKILL.md, .cursor/rules/${id}.mdc and a block in AGENTS.md in the current folder.
# Update: run the same command again. Remove: add "-s remove" after sh.
set -e
ID="${id}"
RAW="${raw}"
Q="${q}"
TAG="${tag}"
strip_block() {
  [ -f AGENTS.md ] || return 0
  awk -v a="<!-- $TAG -->" -v b="<!-- /$TAG -->" '$0==a{s=1;next} $0==b{s=0;next} !s' AGENTS.md > AGENTS.md.davro && mv AGENTS.md.davro AGENTS.md
}
if [ "\${1:-}" = "remove" ]; then
  rm -rf ".claude/skills/$ID" ".cursor/rules/$ID.mdc"
  strip_block
  echo "  DAVRO ${label} removed from $(pwd)"
  exit 0
fi
command -v curl >/dev/null 2>&1 || { echo "curl is required"; exit 1; }
mkdir -p ".claude/skills/$ID" ".cursor/rules"
curl -fsSL "$RAW/SKILL.md$Q" -o ".claude/skills/$ID/SKILL.md"
curl -fsSL "$RAW/cursor.mdc$Q" -o ".cursor/rules/$ID.mdc"
strip_block
curl -fsSL "$RAW/agents.md$Q" >> AGENTS.md
MCP_NOTE="add the MCP server: claude mcp add --transport http davro ${origin}/mcp"
if command -v claude >/dev/null 2>&1; then
  if claude mcp add --transport http davro "${origin}/mcp" >/dev/null 2>&1; then MCP_NOTE="MCP server davro registered in Claude Code"; else MCP_NOTE="MCP server davro already registered in Claude Code"; fi
fi
echo ""
echo "  DAVRO ${label} installed in $(pwd)"
echo "  Claude Code  .claude/skills/$ID/SKILL.md"
echo "  Cursor       .cursor/rules/$ID.mdc"
echo "  Codex & co   AGENTS.md"
echo "  $MCP_NOTE"
echo ""
`;
}

export function psScript({ origin, id, raw, q = "", tag, label }) {
  return `# DAVRO installer: ${label}
# Install:  irm ${origin}/i/... | iex      Remove:  $env:DAVRO_REMOVE=1; irm ... | iex
$ErrorActionPreference = "Stop"
$Id = "${id}"; $Raw = "${raw}"; $Q = "${q}"; $Tag = "${tag}"
function Remove-DavroBlock {
  if (Test-Path "AGENTS.md") {
    $t = [IO.File]::ReadAllText((Join-Path $PWD "AGENTS.md"))
    $p = "(?s)<!-- " + [regex]::Escape($Tag) + " -->.*?<!-- /" + [regex]::Escape($Tag) + " -->\\r?\\n?"
    [IO.File]::WriteAllText((Join-Path $PWD "AGENTS.md"), ($t -replace $p, ""))
  }
}
if ($env:DAVRO_REMOVE -eq "1") {
  Remove-Item -Recurse -Force ".claude\\skills\\$Id" -ErrorAction SilentlyContinue
  Remove-Item -Force ".cursor\\rules\\$Id.mdc" -ErrorAction SilentlyContinue
  Remove-DavroBlock
  $env:DAVRO_REMOVE = $null
  Write-Host "  DAVRO ${label} removed from $PWD"
} else {
  New-Item -ItemType Directory -Force ".claude\\skills\\$Id", ".cursor\\rules" | Out-Null
  Invoke-WebRequest "$Raw/SKILL.md$Q" -OutFile ".claude\\skills\\$Id\\SKILL.md" -UseBasicParsing
  Invoke-WebRequest "$Raw/cursor.mdc$Q" -OutFile ".cursor\\rules\\$Id.mdc" -UseBasicParsing
  Remove-DavroBlock
  $block = (Invoke-WebRequest "$Raw/agents.md$Q" -UseBasicParsing).Content
  Add-Content -Path "AGENTS.md" -Value $block -NoNewline -Encoding utf8
  $note = "add the MCP server: claude mcp add --transport http davro ${origin}/mcp"
  if (Get-Command claude -ErrorAction SilentlyContinue) { try { claude mcp add --transport http davro "${origin}/mcp" *> $null; $note = "MCP server davro registered in Claude Code" } catch {} }
  Write-Host ""
  Write-Host "  DAVRO ${label} installed in $PWD"
  Write-Host "  Claude Code  .claude\\skills\\$Id\\SKILL.md"
  Write-Host "  Cursor       .cursor\\rules\\$Id.mdc"
  Write-Host "  Codex & co   AGENTS.md"
  Write-Host "  $note"
  Write-Host ""
}
`;
}
