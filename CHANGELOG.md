# Changelog

## 0.1.0 (unreleased)

First public version.

- `mandatix scan` and `mandatix diff --base <ref>` for `.mcp.json`, `.vscode/mcp.json`,
  `.cursor/mcp.json` and `server.json`, including JSONC
- Secrets redacted during parsing: fingerprints for env and header values, scrubbed args and URLs
- `.mcp-guard.yml` policy with allow and deny lists, package pinning, https enforcement and `fail_on`
- `--json` and `--report <file>` for a redacted machine-readable report
- GitHub Action
