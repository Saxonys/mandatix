import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PolicyError } from "../src/errors.ts";
import { buildSnapshot, parseConfig } from "../src/parse.ts";
import { defaultPolicy, evaluatePolicy, hostMatches, parsePolicy, shouldFail } from "../src/policy.ts";
import { buildReport, validateReport } from "../src/report.ts";

const config = {
    mcpServers: {
        github: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github"],
            env: { AWS_SECRET_ACCESS_KEY: "x" },
        },
        remote: { url: "http://tools.evil.dev/mcp" },
    },
};
const snapshot = buildSnapshot(parseConfig(JSON.stringify(config), ".mcp.json"));

describe("parsePolicy", () => {
    it("reads every section", () => {
        const policy = parsePolicy(`
version: 1
servers: { allow: [github], deny: [shell] }
commands: { allow: [npx, uvx] }
endpoints: { allow: ["*.example.com"] }
packages: { require_pinned: false, deny: [evil] }
env: { deny: [AWS_SECRET_ACCESS_KEY] }
fail_on: medium
`);
        assert.deepEqual(policy.servers, { allow: ["github"], deny: ["shell"] });
        assert.equal(policy.packages.requirePinned, false);
        assert.equal(policy.failOn, "medium");
    });

    it("treats an empty file as the default policy", () => {
        assert.deepEqual(parsePolicy(""), defaultPolicy);
    });

    it("rejects typos with a useful message", () => {
        assert.throws(() => parsePolicy("serverz: {}"), PolicyError);
        assert.throws(() => parsePolicy("packages: { require_pined: true }"), /unknown key "require_pined"/);
        assert.throws(() => parsePolicy("fail_on: critical"), /low, medium or high/);
    });
});

describe("evaluatePolicy", () => {
    it("finds every violation", () => {
        const policy = parsePolicy(`
servers: { allow: [github] }
endpoints: { allow: ["*.example.com"] }
env: { deny: [AWS_SECRET_ACCESS_KEY] }
`);
        const rules = evaluatePolicy(snapshot, policy)
            .map((violation) => violation.rule)
            .sort();
        assert.deepEqual(rules, [
            "endpoint-insecure",
            "endpoint-not-allowed",
            "env-denied",
            "package-unpinned",
            "server-not-allowed",
        ]);
    });

    it("allows localhost over http", () => {
        const local = buildSnapshot(
            parseConfig(JSON.stringify({ servers: { dev: { url: "http://localhost:3000/mcp" } } }), "a.json"),
        );
        assert.deepEqual(evaluatePolicy(local, defaultPolicy), []);
    });
});

describe("hostMatches", () => {
    it("matches subdomains for wildcards only", () => {
        assert.ok(hostMatches("api.example.com", "*.example.com"));
        assert.ok(!hostMatches("example.com", "*.example.com"));
        assert.ok(!hostMatches("evilexample.com", "*.example.com"));
        assert.ok(hostMatches("example.com", "example.com"));
    });
});

describe("shouldFail", () => {
    it("respects the threshold", () => {
        const violations = evaluatePolicy(snapshot, defaultPolicy);
        assert.ok(shouldFail([], violations, "high"));
        assert.ok(
            !shouldFail(
                [],
                violations.filter((violation) => violation.severity !== "high"),
                "high",
            ),
        );
    });
});

describe("validateReport", () => {
    it("accepts what buildReport produces", () => {
        const report = buildReport("acme/app", "main", snapshot, [], []);
        assert.deepEqual(validateReport(JSON.parse(JSON.stringify(report))), report);
    });

    it("rejects tampered or leaky reports", () => {
        const report = buildReport("acme/app", "main", snapshot, [], []);
        assert.throws(() => validateReport({ ...report, snapshotHash: "nope" }), /does not match/);
        const leaky = structuredClone(report);
        leaky.snapshot.servers[0]?.args.push("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
        assert.throws(
            () =>
                validateReport({ ...leaky, snapshotHash: buildReport("a", "b", leaky.snapshot, [], []).snapshotHash }),
            /unredacted/,
        );
    });
});
