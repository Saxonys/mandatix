# Contributing

Thanks for helping. Bug reports, new config formats and redaction false positives are
the most useful contributions right now.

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
packages/cli/src
  main.ts      flags, exit codes, output
  sources.ts   finding config files, reading them at a git ref
  format.ts    terminal colours and line formatting
```

Core has no I/O. If you need the filesystem, git or the network, the code goes in the CLI.

## Common changes

**A new config format.** Teach `parseConfig` in `parse.ts` to recognise it, add the
default path to `knownConfigPaths` in `cli/src/sources.ts`, and add a test with a real
(scrubbed) sample.

**A new policy rule.** Add the id to `RuleId`, the check to `checkServer`, the YAML key
to `parsePolicy` (unknown keys must still be rejected), a row to the README rule table,
and tests for both the hit and the miss.

**A new secret format.** Add a pattern to `knownTokens` in `redact.ts` and a case to
`redact.test.ts`. Also add a harmless lookalike that must _not_ be redacted.

## Style

- Prettier and ESLint settle formatting; don't fight them.
- Throw the typed errors from `errors.ts`. The CLI turns those into one-line messages
  and exit code 2, while anything else crashes with a stack trace, as it should.
- Comments explain _why_. If one explains _what_, rename something instead.
- Keep dependencies at roughly zero. Core currently depends only on `yaml`.

## Pull requests

Keep them small and focused, with tests. Never paste real secrets into issues, tests or
fixtures, even expired ones. Use obviously fake values.
