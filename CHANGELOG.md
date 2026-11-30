# Changelog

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
