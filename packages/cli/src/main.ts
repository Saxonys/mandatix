#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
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
} from "@mandatix/core";

import { formatChange, formatSummary, formatViolation } from "./format.ts";
import { findConfigs, readAtRef, readWorkingTree } from "./sources.ts";

const usage = `usage: mandatix <scan|diff> [files...] [options]

  scan               check current configs against policy
  diff --base <ref>  also compare against a git ref (e.g. origin/main)

options:
  --policy <file>    policy file (default: .mcp-guard.yml if present)
  --repo <name>      repo name stamped on the report
  --json             print the redacted report instead of text
  --report <file>    also write the redacted report to a file
`;

const defaultPolicyFile = ".mcp-guard.yml";

const exitOk = 0;
const exitFailed = 1;
const exitUsage = 2;

function loadPolicy(file: string | undefined): Policy {
    const chosen = file ?? (existsSync(defaultPolicyFile) ? defaultPolicyFile : undefined);
    return chosen ? parsePolicy(readFileSync(chosen, "utf8")) : defaultPolicy;
}

function printText(report: Report, fileCount: number, failed: boolean): void {
    const { changes, violations, snapshot } = report;
    process.stdout.write(`[*] ${fileCount} config file(s), ${snapshot.servers.length} server(s)\n`);
    for (const line of [...changes.map(formatChange), ...violations.map(formatViolation)]) {
        process.stdout.write(`${line}\n`);
    }
    process.stdout.write(`${formatSummary(changes, violations, failed)}\n`);
}

function run(argv: string[]): number {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            base: { type: "string" },
            policy: { type: "string" },
            repo: { type: "string" },
            report: { type: "string" },
            json: { type: "boolean", default: false },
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

    const files = explicitFiles.length > 0 ? explicitFiles : findConfigs();
    const policy = loadPolicy(values.policy);
    const current = readWorkingTree(files);
    const changes: Change[] = values.base ? diffSnapshots(readAtRef(values.base, files), current) : [];
    const violations = evaluatePolicy(current, policy);
    const failed = shouldFail(changes, violations, policy.failOn);
    const report = buildReport(values.repo ?? "local", values.base ?? "working-tree", current, changes, violations);
    const json = `${JSON.stringify(report, null, 2)}\n`;

    if (values.report) {
        writeFileSync(values.report, json);
    }
    if (values.json) {
        process.stdout.write(json);
    } else {
        printText(report, files.length, failed);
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
