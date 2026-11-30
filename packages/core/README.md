# @mandatix/core

The library behind the [`mandatix`](https://www.npmjs.com/package/mandatix) CLI: parse MCP
configs with secrets redacted, diff two snapshots, and evaluate a policy. Pure functions, no I/O.

```ts
import { buildSnapshot, diffSnapshots, evaluatePolicy, parseConfig, parsePolicy } from "@mandatix/core";

const before = buildSnapshot(parseConfig(oldText, ".mcp.json"));
const after = buildSnapshot(parseConfig(newText, ".mcp.json"));
const changes = diffSnapshots(before, after);
const violations = evaluatePolicy(after, parsePolicy(policyText));
```

Docs: https://github.com/getmandatix/mandatix
