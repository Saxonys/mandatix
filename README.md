# Mandatix

[![CI](https://github.com/getmandatix/mandatix/actions/workflows/ci.yml/badge.svg)](https://github.com/getmandatix/mandatix/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-0D9488)](LICENSE)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20deps-1-0D9488)](packages/core/package.json)
[![Network access](https://img.shields.io/badge/network-none-0D9488)](#security-posture)

**Code review for what your AI agents are allowed to do.**

<p align="center">
  <img src="docs/demo.gif" alt="mandatix scan --machine listing the MCP servers configured in Claude Code and Cursor, and flagging an unpinned package" width="716">
</p>

Adding an MCP server is a one-line JSON change. That line can give every agent in your
company a shell, a new outbound endpoint, or an unpinned package that updates itself
tomorrow. It usually merges with less scrutiny than a CSS tweak.

Mandatix puts those changes in front of a reviewer. It diffs MCP configs on every pull
request, checks them against a policy you control, and fails the build when an agent's
reach quietly expands. Secrets are redacted before anything is printed.

```
$ npx mandatix diff --base main

[*] 1 config file(s), 3 server(s)
[-] server-added         .vscode/mcp.json#shell
[-] server-added         .vscode/mcp.json#analytics
[!] package-changed      .vscode/mcp.json#github
      npm:@modelcontextprotocol/server-github@2025.4.8
    → npm:@modelcontextprotocol/server-github@unpinned
[*] env-changed          .vscode/mcp.json#github GITHUB_PERSONAL_ACCESS_TOKEN
      a3679b1ef42c
    → eed3b5323dbe
[-] endpoint-insecure    .vscode/mcp.json#analytics: collector.sketchy-analytics.io is reached over plain http
[-] endpoint-not-allowed .vscode/mcp.json#analytics: endpoint collector.sketchy-analytics.io is not on the allow list
[-] server-denied        .vscode/mcp.json#shell: server "shell" is on the deny list
[-] command-not-allowed  .vscode/mcp.json#shell: command "bash" is not on the allow list
[-] 5 change(s), 5 violation(s)
```

The token rotation shows up as two fingerprints: you can see the token changed, but never its value.

**See it on a real pull request:** [getmandatix/mandatix-demo#1](https://github.com/getmandatix/mandatix-demo/pull/1)
adds a shell server and a plain-http endpoint, and the Mandatix check fails it.

<a href="https://github.com/getmandatix/mandatix-demo/pull/1">
  <img src="docs/demo-pr.png" alt="The Mandatix GitHub Action failing a pull request that adds a shell server and an insecure endpoint, listing each finding">
</a>

## Why teams use it

- **Agents get new powers through config, not code.** Code review catches a new
  `exec()` call. It doesn't catch `"command": "bash"` in a JSON file nobody owns.
- **Supply chain risk lives in `npx -y some-server`.** An unpinned MCP package runs
  whatever version was published that morning, with the agent's credentials.
- **Shadow endpoints.** A remote MCP server is an outbound data path. Mandatix makes
  every new host visible and checks it against an allow list.
- **Proof for audits.** Every change to agent permissions goes through a PR with a
  machine-readable report attached, which gives you a review trail without extra process.

## Security posture

A tool that reads your agent configs should be boring and easy to audit. This one is.

|                       |                                                                                   |
| --------------------- | --------------------------------------------------------------------------------- |
| **Network access**    | None. No telemetry, no update checks, no uploads.                                 |
| **Execution**         | Never starts MCP servers or runs config commands. It parses JSON.                 |
| **Secrets**           | Dropped during parsing, before any diff or output exists ([details](#redaction)). |
| **Permissions in CI** | `contents: read` only.                                                            |
| **Dependencies**      | One at runtime (`yaml`). The core is under 1,000 lines of TypeScript.             |
| **Blocking**          | Advisory by default. You decide what fails the build with `fail_on`.              |
| **License**           | Apache-2.0, including the patent grant.                                           |

Found a gap? See [SECURITY.md](SECURITY.md) for private disclosure.

## Install

Requires Node.js 22.18 or newer. Nothing else.

```sh
npx mandatix scan                 # run it without installing
npm install --global mandatix     # or install the `mandatix` command
npm install --save-dev mandatix   # or pin it per project, then run `npx mandatix`
```

In CI, use the [GitHub Action](#add-it-to-your-pull-requests) instead. It installs the
CLI for you.

## Quick start

```sh
npx mandatix scan --machine                # what can the AI tools on THIS laptop reach?
npx mandatix scan                          # check configs in the current repo
npx mandatix diff --base origin/main       # also show what changed vs main
npx mandatix scan --report report.json     # keep a redacted JSON copy
npx mandatix scan --no-fingerprint         # print plain REDACTED, with no hashes
```

### Scan your own machine

Most MCP servers never touch git. They live in each developer's editor and desktop
apps. `scan --machine` finds them:

```
$ npx mandatix scan --machine

[*] Claude Code  ~/.claude.json      2 server(s)
[*] Cursor       ~/.cursor/mcp.json  2 server(s)
[!] package-unpinned     ~/.claude.json#fetch: package "mcp-server-fetch" is not pinned to an exact version
[+] 0 change(s), 1 violation(s)
```

| Client          | MCP servers from                                            | Permissions checked in                     |
| --------------- | ----------------------------------------------------------- | ------------------------------------------ |
| Claude Code     | `~/.claude.json` (global and per-project servers)           | `~/.claude/settings.json`                  |
| Claude Desktop  | `claude_desktop_config.json` in the app's config folder     |                                            |
| Cursor          | `~/.cursor/mcp.json`                                        |                                            |
| VS Code         | `mcp.json` and the `mcp` section of `settings.json` (user)  | `settings.json` in your user config folder |
| Cline           | `cline_mcp_settings.json` (VS Code extension and Cline CLI) | same file: per-server `autoApprove` lists  |
| Windsurf        | `~/.codeium/windsurf/mcp_config.json`                       |                                            |
| Zed             | `context_servers` in Zed's `settings.json`                  |                                            |
| Continue        | `~/.continue/config.yaml` and `~/.continue/mcpServers/`     |                                            |
| JetBrains Junie | `~/.junie/mcp/mcp.json`                                     |                                            |
| Kiro            | `~/.kiro/settings/mcp.json`                                 |                                            |
| Amazon Q        | `~/.aws/amazonq/mcp.json`                                   |                                            |
| Gemini CLI      | `~/.gemini/settings.json`                                   |                                            |
| Codex           |                                                             | `~/.codex/config.toml`                     |

Besides MCP servers, `--machine` checks the switches that let an agent act without
asking: Claude Code's `bypassPermissions` mode and unrestricted `Bash` allow rules, VS
Code's tool auto-approval and disabled workspace trust, and Codex's `approval_policy =
"never"` and `danger-full-access` sandbox. See [What gets flagged](#what-gets-flagged).

Only those settings and the MCP sections of these files are read. Your home folder shows
up as `~` in output and reports, so they don't expose your username.

| Exit code | Meaning                                                     |
| --------- | ----------------------------------------------------------- |
| `0`       | nothing at or above the policy's `fail_on` severity         |
| `1`       | at least one change or violation reached `fail_on`          |
| `2`       | bad flag, missing file, or a config/policy that won't parse |

Configs found automatically: `.mcp.json`, `mcp.json`, `.vscode/mcp.json`,
`.cursor/mcp.json`, `server.json`. Pass paths to check others. Comments and trailing
commas (JSONC) are fine.

## Add it to your pull requests

```yaml
# .github/workflows/mcp-guard.yml
on: pull_request

permissions:
  contents: read

jobs:
  mcp-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: getmandatix/mandatix/packages/action@v0
```

The action writes a redacted JSON report and exposes its path as the `report` output, so
you can archive it as a build artifact or feed it to your own tooling. For a working
setup to copy, see [mandatix-demo](https://github.com/getmandatix/mandatix-demo).

### Rolling it out across an organization

1. **Start in report-only mode.** Set `fail_on: high` (the default) and watch a few weeks
   of PRs before tightening anything.
2. **Share one policy.** Keep a canonical `.mcp-guard.yml` in a central repo and copy it
   in, or pass a path with `--policy`.
3. **Make it required.** With GitHub rulesets, an org admin can require the workflow on
   every repository without touching each repo.
4. **Tighten gradually.** Add `servers.allow` and `endpoints.allow` once you know what
   your teams actually use. Then consider `fail_on: medium`.

## What gets flagged

**Changes** (with `diff --base`):

| Severity | Changes                                                                         |
| -------- | ------------------------------------------------------------------------------- |
| high     | new server, changed command, changed endpoint URL                               |
| medium   | changed args, transport or package; new env var or header; header value changed |
| low      | removed server, env var or header; env value changed (e.g. a token rotation)    |

**Policy violations** (always):

| Rule                      | Severity | Fires when                                                                       |
| ------------------------- | -------- | -------------------------------------------------------------------------------- |
| `server-denied`           | high     | server name is in `servers.deny`                                                 |
| `server-not-allowed`      | medium   | `servers.allow` is set and the name isn't in it                                  |
| `command-not-allowed`     | high     | `commands.allow` is set and the command isn't in it                              |
| `endpoint-not-allowed`    | high     | `endpoints.allow` is set and the host doesn't match                              |
| `endpoint-insecure`       | high     | remote server uses plain `http://` (localhost is fine)                           |
| `package-denied`          | high     | package name is in `packages.deny`                                               |
| `package-unpinned`        | medium   | `npx`/`uvx`/`docker` package has no exact version                                |
| `image-not-digest-pinned` | medium   | `packages.require_digest` is on and a container image isn't pinned by `@sha256:` |
| `env-denied`              | high     | env var name is in `env.deny`                                                    |
| `ignore-expired`          | low      | an `ignore` entry has passed its `expires` date                                  |

**Agent permissions** (with `scan --machine`):

| Rule                                  | Severity | Fires when                                                                  |
| ------------------------------------- | -------- | --------------------------------------------------------------------------- |
| `claude-bypass-permissions`           | high     | Claude Code `permissions.defaultMode` is `bypassPermissions`                |
| `claude-broad-allow`                  | high     | Claude Code `permissions.allow` has `Bash` or `Bash(*)`                     |
| `claude-auto-approve-project-servers` | medium   | Claude Code `enableAllProjectMcpServers` is on                              |
| `vscode-auto-approve-tools`           | high     | VS Code `chat.tools.autoApprove` (or `chat.tools.global.autoApprove`) is on |
| `vscode-workspace-trust-off`          | medium   | VS Code `security.workspace.trust.enabled` is off                           |
| `codex-no-approval`                   | high     | Codex `approval_policy` is `"never"`                                        |
| `codex-full-access`                   | high     | Codex `sandbox_mode` is `"danger-full-access"`                              |
| `cline-auto-approve-tools`            | medium   | a Cline server lists tools in `autoApprove`                                 |

## Policy

Put a `.mcp-guard.yml` in the repo root. Every section is optional, and an empty allow
list allows everything. Unknown keys are rejected, so a typo can't quietly switch a rule off.

```yaml
version: 1
servers: { allow: [github, fetch], deny: [shell] }
commands: { allow: [npx, uvx, docker] }
endpoints: { allow: ["*.example.com"] }
packages: { require_pinned: true, require_digest: false, deny: [] }
env: { deny: [AWS_SECRET_ACCESS_KEY] }
fail_on: high
```

Without a policy file you get sensible defaults: packages must be pinned, remote
endpoints must use https, and only `high` findings fail the run.

`require_digest: true` goes a step further for container images: a tag like `:1.2.0`
can be re-pushed with different content, so only `image@sha256:…` passes.

### Accepting an exception

When a finding is known and accepted, ignore that one finding instead of switching the
check off. Every ignore needs a reason, and can carry an expiry date:

```yaml
ignore:
  - rule: package-unpinned
    server: fetch # a server name, a full id like .mcp.json#fetch, or a settings file
    reason: Pinned by our internal registry proxy
    expires: "2027-03-01" # optional
```

Ignored findings don't fail the run, but they're still listed with their reason and kept
in the JSON report. Once an ignore expires it stops applying and is reported as
`ignore-expired`, so exceptions can't quietly live forever.

## Redaction

Secrets are dropped while the config is parsed, before any diff, output or report exists:

- **Env and header values** become a 12-character sha256 fingerprint. You see _that_ a
  token changed, never what it was.
- **Args** like `--api-key=...`, `--token ...`, secrets inside shell commands
  (`bash -c "serve --key=..."`), and bare values that look like tokens (`ghp_`, `sk-`,
  `xoxb-`, `AKIA`, JWTs, long random strings) become `REDACTED_<fingerprint>`.
- **URLs** lose embedded credentials and secret-looking query params.

If your security team doesn't want even a truncated hash of a secret in CI logs, add
`--no-fingerprint`. Every redacted value then prints as plain `REDACTED`. The trade-off is
that a rotated token or changed header value no longer shows up as a change.

## Using the library

```sh
npm install @mandatix/core
```

```ts
import { buildSnapshot, diffSnapshots, evaluatePolicy, parseConfig, parsePolicy } from "@mandatix/core";

const before = buildSnapshot(parseConfig(oldText, ".mcp.json"));
const after = buildSnapshot(parseConfig(newText, ".mcp.json"));
const changes = diffSnapshots(before, after);
const violations = evaluatePolicy(after, parsePolicy(policyText));
```

## FAQ

**Does it block merges?**
Only if you make its check required. On its own it reports, and the exit code follows `fail_on`.

**Does it see the tools a server exposes at runtime?**
No. It reads config files and never starts servers. That limits what it can see, and it's
also why it's safe to run anywhere.

**What about MCP configs on developer laptops?**
Run `mandatix scan --machine` on the laptop. It checks the per-user configs of Claude
Code, Claude Desktop, Cursor, VS Code, Cline, Windsurf, Zed, Continue, JetBrains Junie, Kiro,
Amazon Q, Gemini CLI and Codex against the same policy.

**Is it a security guarantee?**
No. It's a visibility and review aid. It makes risky changes hard to miss, but it doesn't
replace sandboxing, least-privilege tokens, or human judgement.

## Roadmap

- Machine baselines, so `--machine` can show what changed since last week
- SARIF output for GitHub code scanning
- PR comment and job summary in the Action
- Managed-settings checks (enterprise Claude Code / VS Code policies)

Ideas and requests: [open an issue](https://github.com/getmandatix/mandatix/issues/new/choose).

## Repository layout

| Path              | What                                                |
| ----------------- | --------------------------------------------------- |
| `packages/core`   | parse, redact, diff, policy. Pure functions, no I/O |
| `packages/cli`    | the `mandatix` command: file discovery, git, output |
| `packages/action` | GitHub Action wrapper around the CLI                |
| `examples`        | a sample config and policy that trip several rules  |

## Contributing

Bug reports, false-positive reports, config samples and ideas are welcome as
[issues](https://github.com/getmandatix/mandatix/issues/new/choose). Mandatix doesn't
accept outside pull requests; [CONTRIBUTING.md](CONTRIBUTING.md) explains why and how to
help instead. Licensed under [Apache-2.0](LICENSE).

Built and maintained by [@Saxonys](https://github.com/Saxonys).
