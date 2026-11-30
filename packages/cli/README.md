# mandatix

Catch permission drift in MCP and AI agent configs before it merges.

```sh
npx mandatix scan                       # check configs against your policy
npx mandatix diff --base origin/main    # also show what changed vs main
```

Flags new MCP servers, changed commands and endpoints, unpinned packages, and policy
violations. Secrets are redacted during parsing, and nothing leaves your machine.

Full docs, policy reference and the GitHub Action: https://github.com/getmandatix/mandatix
