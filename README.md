# Mandatix

[![CI](https://github.com/Saxonys/mandatix/actions/workflows/ci.yml/badge.svg)](https://github.com/Saxonys/mandatix/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-0D9488)](LICENSE)

Catch permission drift in MCP and AI agent configs before it merges.

When someone adds an MCP server, swaps a command, points a tool at a new endpoint, or
unpins a package, Mandatix shows it in the PR and checks it against your policy. It only
reads config files. It never starts servers or proxies agent traffic, and nothing leaves
your machine.

```
[*] 1 config file(s), 4 server(s)
[-] server-added       .mcp.json#shell
[-] endpoint-insecure  .mcp.json#analytics: analytics.example.com is reached over plain http
[!] package-unpinned   .mcp.json#fetch: package "mcp-server-fetch" is not pinned to an exact version
[-] 1 change(s), 2 violation(s)
```

## Quick start

```sh
npx mandatix scan                          # check configs in the current repo
npx mandatix diff --base origin/main       # also show what changed vs main
npx mandatix scan --report report.json     # keep a redacted JSON copy
```

| Exit code | Meaning                                                     |
| --------- | ----------------------------------------------------------- |
| `0`       | nothing at or above the policy's `fail_on` severity         |
| `1`       | at least one change or violation reached `fail_on`          |
| `2`       | bad flag, missing file, or a config/policy that won't parse |

Configs found automatically: `.mcp.json`, `mcp.json`, `.vscode/mcp.json`,
`.cursor/mcp.json`, `server.json`. Pass paths to check others. Comments and trailing
commas (JSONC) are fine.

## What gets flagged

**Changes** (only with `diff --base`):

| Severity | Changes                                                                         |
| -------- | ------------------------------------------------------------------------------- |
| high     | new server, changed command, changed endpoint URL                               |
| medium   | changed args, transport or package; new env var or header; header value changed |
| low      | removed server, env var or header; env value changed (e.g. a token rotation)    |

**Policy violations** (always):

| Rule                   | Severity | Fires when                                             |
| ---------------------- | -------- | ------------------------------------------------------ |
| `server-denied`        | high     | server name is in `servers.deny`                       |
| `server-not-allowed`   | medium   | `servers.allow` is set and the name isn't in it        |
| `command-not-allowed`  | high     | `commands.allow` is set and the command isn't in it    |
| `endpoint-not-allowed` | high     | `endpoints.allow` is set and the host doesn't match    |
| `endpoint-insecure`    | high     | remote server uses plain `http://` (localhost is fine) |
| `package-denied`       | high     | package name is in `packages.deny`                     |
| `package-unpinned`     | medium   | `npx`/`uvx`/`docker` package has no exact version      |
| `env-denied`           | high     | env var name is in `env.deny`                          |

## Policy

Put a `.mcp-guard.yml` in the repo root. Every section is optional, and an empty allow
list allows everything. Unknown keys are rejected, so a typo can't quietly switch a rule off.

```yaml
version: 1
servers: { allow: [github, fetch], deny: [shell] }
commands: { allow: [npx, uvx, docker] }
endpoints: { allow: ["*.example.com"] }
packages: { require_pinned: true, deny: [] }
env: { deny: [AWS_SECRET_ACCESS_KEY] }
fail_on: high
```

Without a policy file you get the defaults: packages must be pinned, remote endpoints must
use https, and the run fails on `high`.

## GitHub Action

```yaml
on: pull_request

jobs:
  mcp-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: Saxonys/mandatix/packages/action@v0
```

The action writes a redacted report and exposes its path as the `report` output.

## Redaction

Secrets are dropped while the config is parsed, before any diff, output or report exists:

- **Env and header values** become a 12-character sha256 fingerprint. You still see
  _that_ a token changed, never what it was.
- **Args** like `--api-key=...`, `--token ...`, and bare values that look like tokens
  (known prefixes such as `ghp_`, `sk-`, `xoxb-`, `AKIA`, or long random strings)
  become `REDACTED_<fingerprint>`.
- **URLs** lose embedded credentials and any secret-looking query params.

If you find a value that gets through, please report it privately (see [SECURITY.md](SECURITY.md)).

## Using the library

```ts
import { buildSnapshot, diffSnapshots, evaluatePolicy, parseConfig, parsePolicy } from "@mandatix/core";

const before = buildSnapshot(parseConfig(oldText, ".mcp.json"));
const after = buildSnapshot(parseConfig(newText, ".mcp.json"));
const changes = diffSnapshots(before, after);
const violations = evaluatePolicy(after, parsePolicy(policyText));
```

## Repository layout

| Path              | What                                                |
| ----------------- | --------------------------------------------------- |
| `packages/core`   | parse, redact, diff, policy. Pure functions, no I/O |
| `packages/cli`    | the `mandatix` command: file discovery, git, output |
| `packages/action` | GitHub Action wrapper around the CLI                |
| `examples`        | a sample config and policy that trip several rules  |

## Limitations

Mandatix reads config files. It doesn't start servers, so it can't see the tool list a
server advertises at runtime. It is a visibility aid, not a security guarantee.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under [Apache-2.0](LICENSE).
