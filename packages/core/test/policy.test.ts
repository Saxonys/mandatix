import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PolicyError } from "../src/errors.ts";
import { buildSnapshot, parseConfig } from "../src/parse.ts";
import { applyIgnores, defaultPolicy, evaluatePolicy, hostMatches, parsePolicy, shouldFail } from "../src/policy.ts";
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

describe("ignores", () => {
    const today = "2026-12-01";

    it("needs a known rule and a reason", () => {
        assert.throws(() => parsePolicy("ignore: [{ rule: package-unpinned }]"), /reason is required/);
        assert.throws(() => parsePolicy("ignore: [{ rule: no-such-rule, reason: x }]"), /not a known rule/);
        assert.throws(() => parsePolicy("ignore: [{ rule: package-unpinned, reason: x, expires: soon }]"), /date/);
        assert.throws(() => parsePolicy("ignore: [{ rule: package-unpinned, reason: x, typo: 1 }]"), /unknown key/);
    });

    it("suppresses matching findings and records why", () => {
        const policy = parsePolicy(`
ignore:
  - rule: package-unpinned
    server: github
    reason: vendor pins it upstream
    expires: "2027-03-01"
`);
        const { violations, ignored } = applyIgnores(evaluatePolicy(snapshot, defaultPolicy), policy.ignore, today);
        assert.ok(!violations.some((violation) => violation.rule === "package-unpinned"));
        assert.equal(ignored.length, 1);
        assert.equal(ignored[0]?.reason, "vendor pins it upstream");
    });

    it("stops applying after it expires and says so", () => {
        const policy = parsePolicy("ignore: [{ rule: package-unpinned, reason: temporary, expires: '2026-01-01' }]");
        const { violations, ignored } = applyIgnores(evaluatePolicy(snapshot, defaultPolicy), policy.ignore, today);
        assert.equal(ignored.length, 0);
        assert.ok(violations.some((violation) => violation.rule === "package-unpinned"));
        assert.ok(violations.some((violation) => violation.rule === "ignore-expired" && violation.severity === "low"));
    });

    it("matches settings findings by their file", () => {
        const finding = {
            rule: "codex-no-approval" as const,
            server: "~/.codex/config.toml",
            severity: "high" as const,
            message: "",
        };
        const policy = parsePolicy(
            'ignore: [{ rule: codex-no-approval, server: "~/.codex/config.toml", reason: sandbox VM only }]',
        );
        assert.equal(applyIgnores([finding], policy.ignore, today).ignored.length, 1);
    });
});

describe("digest pinning", () => {
    const images = buildSnapshot(
        parseConfig(
            JSON.stringify({
                mcpServers: {
                    tagged: { command: "docker", args: ["run", "-i", "ghcr.io/acme/mcp:1.2.0"] },
                    digested: {
                        command: "docker",
                        args: ["run", "-i", `ghcr.io/acme/mcp@sha256:${"a".repeat(64)}`],
                    },
                    floating: { command: "docker", args: ["run", "-i", "ghcr.io/acme/mcp"] },
                },
            }),
            ".mcp.json",
        ),
    );

    it("is off by default", () => {
        const rules = evaluatePolicy(images, defaultPolicy).map((violation) => violation.rule);
        assert.ok(!rules.includes("image-not-digest-pinned"));
    });

    it("flags tagged images once enabled, without double-flagging unpinned ones", () => {
        const policy = parsePolicy("packages: { require_digest: true }");
        const findings = evaluatePolicy(images, policy).map((violation) => `${violation.rule} ${violation.server}`);
        assert.deepEqual(findings.sort(), [
            "image-not-digest-pinned .mcp.json#tagged",
            "package-unpinned .mcp.json#floating",
        ]);
    });
});
