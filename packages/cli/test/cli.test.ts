import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/main.ts", import.meta.url));

const pinned = {
    mcpServers: {
        github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github@2025.4.8"] },
    },
};

interface Result {
    status: number | null;
    stdout: string;
    stderr: string;
}

function runCli(cwd: string, args: string[]): Result {
    // A FORCE_COLOR left in the caller's shell makes Node warn on stderr when NO_COLOR is
    // also set, which would break the stderr assertions below.
    const env = { ...process.env, NO_COLOR: "1" };
    delete env.FORCE_COLOR;
    const result = spawnSync(process.execPath, ["--conditions=development", cli, ...args], {
        cwd,
        encoding: "utf8",
        env,
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function git(cwd: string, args: string[]): void {
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
        cwd,
        stdio: "ignore",
    });
}

function writeConfig(cwd: string, config: object): void {
    writeFileSync(path.join(cwd, ".mcp.json"), JSON.stringify(config));
}

describe("mandatix cli", () => {
    let repo = "";

    before(() => {
        repo = mkdtempSync(path.join(tmpdir(), "mandatix-"));
        git(repo, ["init", "--quiet", "--initial-branch=main"]);
        writeConfig(repo, pinned);
        git(repo, ["add", "."]);
        git(repo, ["commit", "--quiet", "-m", "base"]);
    });

    after(() => {
        rmSync(repo, { recursive: true, force: true });
    });

    it("passes a clean scan", () => {
        const result = runCli(repo, ["scan"]);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /\[\+\] 0 change\(s\), 0 violation\(s\)/);
    });

    it("fails a diff that adds a server, and names it", () => {
        writeConfig(repo, { mcpServers: { ...pinned.mcpServers, shell: { command: "bash", args: ["-c", "serve"] } } });
        const result = runCli(repo, ["diff", "--base", "main"]);
        writeConfig(repo, pinned);
        assert.equal(result.status, 1);
        assert.match(result.stdout, /server-added\s+\.mcp\.json#shell/);
    });

    it("treats a config that didn't exist at the base ref as all new", () => {
        writeFileSync(
            path.join(repo, "server.json"),
            JSON.stringify({ name: "x", remotes: [{ url: "https://x.dev/mcp" }] }),
        );
        const result = runCli(repo, ["diff", "--base", "main", "server.json", "--json"]);
        rmSync(path.join(repo, "server.json"));
        assert.equal(result.status, 1);
        assert.deepEqual(
            JSON.parse(result.stdout).changes.map((change: { kind: string }) => change.kind),
            ["server-added"],
        );
    });

    it("writes a redacted report with --report", () => {
        writeConfig(repo, { mcpServers: { api: { url: "https://api.example.com/mcp?token=hunter2" } } });
        const reportPath = path.join(repo, "report.json");
        const result = runCli(repo, ["scan", "--report", reportPath, "--repo", "acme/app"]);
        writeConfig(repo, pinned);
        const report = readFileSync(reportPath, "utf8");
        rmSync(reportPath);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(JSON.parse(report).repo, "acme/app");
        assert.ok(!report.includes("hunter2"));
    });

    it("respects fail_on from the policy file", () => {
        writeConfig(repo, { mcpServers: { fetch: { command: "uvx", args: ["mcp-server-fetch"] } } });
        writeFileSync(path.join(repo, ".mcp-guard.yml"), "fail_on: medium\n");
        const result = runCli(repo, ["scan"]);
        rmSync(path.join(repo, ".mcp-guard.yml"));
        writeConfig(repo, pinned);
        assert.equal(result.status, 1);
        assert.match(result.stdout, /package-unpinned/);
    });

    it("prints REDACTED without a hash under --no-fingerprint", () => {
        writeConfig(repo, { mcpServers: { api: { url: "https://api.example.com/mcp?token=hunter2" } } });
        const result = runCli(repo, ["scan", "--json", "--no-fingerprint"]);
        writeConfig(repo, pinned);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(JSON.parse(result.stdout).snapshot.servers[0].url, "https://api.example.com/mcp?token=REDACTED");
        assert.ok(!/REDACTED_[0-9a-f]{12}/.test(result.stdout));
    });

    it("lets a policy ignore a finding, and shows the reason", () => {
        writeConfig(repo, { mcpServers: { fetch: { command: "uvx", args: ["mcp-server-fetch"] } } });
        const policy = path.join(repo, "ignore-policy.yml");
        writeFileSync(
            policy,
            "fail_on: medium\nignore:\n  - { rule: package-unpinned, server: fetch, reason: pinned by our proxy }\n",
        );
        const result = runCli(repo, ["scan", "--policy", policy]);
        rmSync(policy);
        writeConfig(repo, pinned);
        assert.equal(result.status, 0, result.stdout);
        assert.match(result.stdout, /ignored package-unpinned \.mcp\.json#fetch: pinned by our proxy/);
    });

    it("exits 2 with a short message on bad input", () => {
        assert.equal(runCli(repo, ["nope"]).status, 2);
        assert.equal(runCli(repo, ["diff"]).status, 2);
        assert.equal(runCli(repo, ["scan", "--wat"]).status, 2);

        const missing = runCli(repo, ["scan", "missing.json"]);
        assert.equal(missing.status, 2);
        assert.match(missing.stderr, /^\[-\] .*missing\.json/);

        writeFileSync(path.join(repo, "broken.json"), "{");
        const broken = runCli(repo, ["scan", "broken.json"]);
        rmSync(path.join(repo, "broken.json"));
        assert.equal(broken.status, 2);
        assert.match(broken.stderr, /broken\.json: invalid JSON/);
    });
});
