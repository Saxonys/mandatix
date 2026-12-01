# Contributing

Mandatix is open source but not open contribution: it doesn't accept pull requests from
outside the project. Every line is written and maintained in one place, which keeps the
codebase consistent and its licensing simple.

You're still very welcome to shape it. Most of what improves Mandatix comes from people
who use it, and none of that needs a pull request.

## How to help

- **Report a bug.** [Open an issue](https://github.com/getmandatix/mandatix/issues/new/choose)
  with the command you ran, what you expected, and what happened.
- **Report a false positive or a missed secret.** If redaction scrubbed something harmless,
  or let something secret-looking through, describe its shape (for example "32 hex
  characters after `--key`"). Never paste a real secret, even an expired one.
- **Share a config format.** If your MCP client or manifest isn't recognised, open an
  issue with a scrubbed sample and where the file lives.
- **Suggest a rule or feature.** Start a discussion or open an issue describing the
  problem you're trying to solve.
- **Found a vulnerability?** Report it privately, as described in [SECURITY.md](SECURITY.md).

If you include a suggested fix in an issue, thank you. It will be read and the change
written into the codebase directly, rather than merged as-is.

## Forking

Mandatix is licensed under [Apache-2.0](LICENSE), so you're free to fork it and change it
for your own use. The rest of this file is a guide to the code for that.

## Setup

You need Node 22.18 or newer, which runs TypeScript directly, so there's no build step
for tests.

```sh
npm install
npm run check    # format, lint, typecheck, test: the same thing CI runs
npm run format   # fix formatting
```

Run the CLI from source:

```sh
cd examples
node --conditions=development ../packages/cli/src/main.ts scan
```

## How the code is laid out

```
packages/core/src
  types.ts     Server, Snapshot, PackageRef: the redacted shapes everything else uses
  parse.ts     config file → Server[]   (calls redact; raw values never leave this file)
  redact.ts    secret detection, fingerprints, URL and arg scrubbing
  packages.ts  npx/uvx/docker command → package name + pinned version
  jsonc.ts     comment and trailing-comma stripping
  diff.ts      Snapshot × Snapshot → Change[]
  policy.ts    .mcp-guard.yml parsing and Snapshot → Violation[]
  report.ts    the JSON report shape and its validator
  settings.ts  agent permission checks for Claude Code, VS Code and Codex settings
packages/cli/src
  main.ts      flags, exit codes, output
  machine.ts   per-user client configs for scan --machine
  sources.ts   finding config files, reading them at a git ref
  format.ts    terminal colours and line formatting
```

Core has no I/O. Anything that touches the filesystem, git or the network lives in the CLI.
