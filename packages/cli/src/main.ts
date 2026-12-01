#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
    applyIgnores,
    buildReport,
    defaultPolicy,
    diffSnapshots,
    evaluatePolicy,
    GuardError,
    parsePolicy,
    shouldFail,
    type Change,
    type Policy,
    type Report,
    type Snapshot,
    type Violation,
    withoutFingerprints,
} from "@mandatix/core";

import { formatChange, formatIgnored, formatSummary, formatViolation } from "./format.ts";
import { currentEnvironment, scanMachine } from "./machine.ts";
import { findConfigs, readAtRef, readWorkingTree } from "./sources.ts";

const usage = `usage: mandatix <scan|diff> [files...] [options]

  scan               check current configs against policy
  scan --machine     check this user's AI clients instead (Claude, Cursor, VS Code...)
  diff --base <ref>  also compare against a git ref (e.g. origin/main)

options:
  --policy <file>    policy file (default: .mcp-guard.yml if present)
  --repo <name>      repo name stamped on the report
  --json             print the redacted report instead of text
  --report <file>    also write the redacted report to a file
  --no-fingerprint   print REDACTED with no hash; rotated secrets no longer show as changes
`;

const defaultPolicyFile = ".mcp-guard.yml";

const exitOk = 0;
const exitFailed = 1;
const exitUsage = 2;

function loadPolicy(file: string | undefined): Policy {
    const chosen = file ?? (existsSync(defaultPolicyFile) ? defaultPolicyFile : undefined);
    return chosen ? parsePolicy(readFileSync(chosen, "utf8")) : defaultPolicy;
}

interface Target {
    snapshot: Snapshot;
    findings: Violation[];
    header: string[];
}

function readRepoTarget(files: string[]): Target {
    const snapshot = readWorkingTree(files);
    const header = [`[*] ${files.length} config file(s), ${snapshot.servers.length} server(s)`];
    return { snapshot, findings: [], header };
}

function readMachineTarget(): Target {
    const { snapshot, findings, found } = scanMachine(currentEnvironment());
    if (found.length === 0) {
        return { snapshot, findings, header: ["[*] no MCP servers or agent settings found for this user"] };
    }
    const clientWidth = Math.max(...found.map((entry) => entry.client.length));
    const sourceWidth = Math.max(...found.map((entry) => entry.source.length));
    const header = found.map((entry) => {
        const detail = entry.servers > 0 ? `${entry.servers} server(s)` : "permissions checked";
        return `[*] ${entry.client.padEnd(clientWidth)}  ${entry.source.padEnd(sourceWidth)}  ${detail}`;
    });
    return { snapshot, findings, header };
}

function printText(report: Report, header: string[], failed: boolean): void {
    const { changes, violations, ignored } = report;
    const lines = [
        ...header,
        ...changes.map(formatChange),
        ...violations.map(formatViolation),
        ...ignored.map(formatIgnored),
    ];
    for (const line of lines) {
        process.stdout.write(`${line}\n`);
    }
    process.stdout.write(`${formatSummary(changes, violations, failed)}\n`);
}

function run(argv: string[]): number {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        allowNegative: true,
        options: {
            base: { type: "string" },
            policy: { type: "string" },
            repo: { type: "string" },
            report: { type: "string" },
            json: { type: "boolean", default: false },
            machine: { type: "boolean", default: false },
            fingerprint: { type: "boolean", default: true },
            help: { type: "boolean", short: "h", default: false },
        },
    });
    const [command, ...explicitFiles] = positionals;
    if (values.help) {
        process.stdout.write(usage);
        return exitOk;
    }
    if (command !== "scan" && command !== "diff") {
        process.stderr.write(usage);
        return exitUsage;
    }
    if (command === "diff" && !values.base) {
        process.stderr.write("[-] diff needs --base <git ref>\n");
        return exitUsage;
    }
    if (values.machine && (command !== "scan" || explicitFiles.length > 0)) {
        process.stderr.write("[-] --machine only works with scan, without file arguments\n");
        return exitUsage;
    }

    const files = explicitFiles.length > 0 ? explicitFiles : findConfigs();
    const policy = loadPolicy(values.policy);
    const target = values.machine ? readMachineTarget() : readRepoTarget(files);
    const present = (snapshot: Snapshot): Snapshot =>
        values.fingerprint ? snapshot : { servers: snapshot.servers.map(withoutFingerprints) };
    const snapshot = present(target.snapshot);
    const changes: Change[] = values.base ? diffSnapshots(present(readAtRef(values.base, files)), snapshot) : [];
    const today = new Date().toISOString().slice(0, 10);
    const found = [...evaluatePolicy(snapshot, policy), ...target.findings];
    const { violations, ignored } = applyIgnores(found, policy.ignore, today);
    const failed = shouldFail(changes, violations, policy.failOn);
    const repo = values.repo ?? (values.machine ? "machine" : "local");
    const report = buildReport(repo, values.base ?? "working-tree", snapshot, changes, violations, ignored);
    const json = `${JSON.stringify(report, null, 2)}\n`;

    if (values.report) {
        writeFileSync(values.report, json);
    }
    if (values.json) {
        process.stdout.write(json);
    } else {
        printText(report, target.header, failed);
    }
    return failed ? exitFailed : exitOk;
}

// Bad configs, bad flags and missing files are the user's to fix, so they get a
// one-line message. Anything else is a bug and keeps its stack trace.
function isUserError(error: unknown): error is Error {
    if (error instanceof GuardError) {
        return true;
    }
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" && (code.startsWith("ERR_PARSE_ARGS") || code === "ENOENT");
}

try {
    process.exitCode = run(process.argv.slice(2));
} catch (error) {
    if (!isUserError(error)) {
        throw error;
    }
    process.stderr.write(`[-] ${error.message}\n`);
    process.exitCode = exitUsage;
}
