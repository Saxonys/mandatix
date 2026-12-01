# Changelog

## Unreleased

- `scan --machine` now also finds MCP servers configured in Cline (VS Code extension and
  CLI), Zed, Continue (`config.yaml` and `mcpServers/`), JetBrains Junie, Kiro and
  Amazon Q, and flags Cline servers that auto-approve tools
- A per-user MCP file that exists but has no servers is skipped instead of failing the scan
- `scan --machine` now checks agent permission settings: Claude Code bypass mode,
  unrestricted `Bash` allow rules and auto-enabled project servers; VS Code tool
  auto-approval and disabled workspace trust; Codex `approval_policy = "never"` and
  `danger-full-access`
- Policy `ignore` entries accept a known finding with a required reason and optional
  expiry date; ignored findings are listed and kept in the report, expired ones are reported
- `packages.require_digest` requires container images to be pinned by `@sha256` digest
- `--no-fingerprint` (and the Action's `fingerprints: "false"` input) prints plain `REDACTED`
  instead of `REDACTED_<hash>`
- The JSON report gains an `ignored` list

## 0.1.2

- Windows configs that launch servers through `cmd /c npx ...` now have their package
  detected, so `package-unpinned` applies to them
- URLs are kept exactly as written unless a credential is removed

## 0.1.1

- Repository moved to [getmandatix/mandatix](https://github.com/getmandatix/mandatix);
  npm links updated
- Published from CI with npm provenance
- Fixed the `bin` path format that npm 11 warned about

## 0.1.0

First public version.

- `mandatix scan` and `mandatix diff --base <ref>` for `.mcp.json`, `.vscode/mcp.json`,
  `.cursor/mcp.json` and `server.json`, including JSONC
- Secrets redacted during parsing: fingerprints for env and header values, scrubbed args and URLs
- `.mcp-guard.yml` policy with allow and deny lists, package pinning, https enforcement and `fail_on`
- `mandatix scan --machine` for per-user configs of Claude Code, Claude Desktop, Cursor,
  VS Code, Windsurf and Gemini CLI, with the home folder shown as `~`
- `--json` and `--report <file>` for a redacted machine-readable report
- GitHub Action
