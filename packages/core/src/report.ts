import { createHash } from "node:crypto";

import type { Change } from "./diff.ts";
import { ReportError } from "./errors.ts";
import type { Violation } from "./policy.ts";
import { looksSecret } from "./redact.ts";
import type { Snapshot } from "./types.ts";

// The only thing that ever leaves the developer's machine. Built from an
// already-redacted snapshot, so it carries names, fingerprints and policy results.
export interface Report {
    version: 1;
    repo: string;
    ref: string;
    snapshotHash: string;
    snapshot: Snapshot;
    changes: Change[];
    violations: Violation[];
}

export function hashSnapshot(snapshot: Snapshot): string {
    return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

export function buildReport(
    repo: string,
    ref: string,
    snapshot: Snapshot,
    changes: Change[],
    violations: Violation[],
): Report {
    return { version: 1, repo, ref, snapshotHash: hashSnapshot(snapshot), snapshot, changes, violations };
}

// Server-side gate for incoming reports. Shape problems and anything that still
// looks like a live credential are rejected instead of stored.
export function validateReport(payload: unknown): Report {
    if (typeof payload !== "object" || payload === null) {
        throw new ReportError("report must be a JSON object");
    }
    const report = payload as Partial<Report>;
    if (report.version !== 1) {
        throw new ReportError("unsupported report version");
    }
    if (typeof report.repo !== "string" || !report.repo || typeof report.ref !== "string") {
        throw new ReportError("repo and ref are required");
    }
    if (!report.snapshot || !Array.isArray(report.snapshot.servers)) {
        throw new ReportError("snapshot.servers must be a list");
    }
    if (!Array.isArray(report.changes) || !Array.isArray(report.violations)) {
        throw new ReportError("changes and violations must be lists");
    }
    if (report.snapshotHash !== hashSnapshot(report.snapshot)) {
        throw new ReportError("snapshotHash does not match snapshot");
    }
    const leaked = report.snapshot.servers.flatMap((server) => server.args).find(looksSecret);
    if (leaked !== undefined) {
        throw new ReportError("snapshot contains an unredacted value; upgrade the CLI");
    }
    return report as Report;
}
