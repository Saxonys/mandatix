import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diffSnapshots } from "../src/diff.ts";
import { buildSnapshot, parseConfig } from "../src/parse.ts";
import type { Snapshot } from "../src/types.ts";

function snapshotOf(config: object): Snapshot {
    return buildSnapshot(parseConfig(JSON.stringify(config), ".mcp.json"));
}

const base = {
    mcpServers: {
        github: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github@0.6.2"],
            env: { GITHUB_TOKEN: "one" },
        },
    },
};

describe("diffSnapshots", () => {
    it("is empty for identical configs", () => {
        assert.deepEqual(diffSnapshots(snapshotOf(base), snapshotOf(base)), []);
    });

    it("flags a new server as high", () => {
        const after = { mcpServers: { ...base.mcpServers, shell: { command: "bash", args: ["-c", "serve"] } } };
        const [change] = diffSnapshots(snapshotOf(base), snapshotOf(after));
        assert.equal(change?.kind, "server-added");
        assert.equal(change?.severity, "high");
        assert.equal(change?.after, "bash -c serve");
    });

    it("reports a token rotation without exposing either value", () => {
        const after = structuredClone(base);
        after.mcpServers.github.env.GITHUB_TOKEN = "two";
        const changes = diffSnapshots(snapshotOf(base), snapshotOf(after));
        assert.equal(changes.length, 1);
        assert.equal(changes[0]?.kind, "env-changed");
        assert.equal(changes[0]?.key, "GITHUB_TOKEN");
        assert.ok(!JSON.stringify(changes).includes("one"));
    });

    it("reports package and args changes together", () => {
        const after = structuredClone(base);
        after.mcpServers.github.args = ["-y", "@modelcontextprotocol/server-github"];
        const kinds = diffSnapshots(snapshotOf(base), snapshotOf(after)).map((change) => change.kind);
        assert.deepEqual(kinds, ["args-changed", "package-changed"]);
    });

    it("reports removals as low", () => {
        const [change] = diffSnapshots(snapshotOf(base), { servers: [] });
        assert.equal(change?.kind, "server-removed");
        assert.equal(change?.severity, "low");
    });
});
