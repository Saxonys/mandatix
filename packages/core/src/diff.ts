import { formatPackage } from "./packages.ts";
import type { Server, Severity, Snapshot } from "./types.ts";

export type ChangeKind =
    | "server-added"
    | "server-removed"
    | "transport-changed"
    | "command-changed"
    | "args-changed"
    | "url-changed"
    | "package-changed"
    | "env-added"
    | "env-removed"
    | "env-changed"
    | "header-added"
    | "header-removed"
    | "header-changed";

export interface Change {
    kind: ChangeKind;
    server: string;
    key: string | null;
    before: string | null;
    after: string | null;
    severity: Severity;
}

// Anything that widens what an agent can run or reach is high; removals are low.
export const severityByKind: Record<ChangeKind, Severity> = {
    "server-added": "high",
    "server-removed": "low",
    "transport-changed": "medium",
    "command-changed": "high",
    "args-changed": "medium",
    "url-changed": "high",
    "package-changed": "medium",
    "env-added": "medium",
    "env-removed": "low",
    "env-changed": "low",
    "header-added": "medium",
    "header-removed": "low",
    "header-changed": "medium",
};

export function diffSnapshots(before: Snapshot, after: Snapshot): Change[] {
    const previous = new Map(before.servers.map((server) => [server.id, server]));
    const current = new Map(after.servers.map((server) => [server.id, server]));
    const changes: Change[] = [];

    for (const [id, server] of current) {
        const old = previous.get(id);
        if (!old) {
            changes.push(makeChange("server-added", id, null, null, describe(server)));
            continue;
        }
        changes.push(...diffServer(old, server));
    }
    for (const [id, server] of previous) {
        if (!current.has(id)) {
            changes.push(makeChange("server-removed", id, null, describe(server), null));
        }
    }
    return changes;
}

function diffServer(old: Server, server: Server): Change[] {
    const fields: [ChangeKind, string | null, string | null][] = [
        ["transport-changed", old.transport, server.transport],
        ["command-changed", old.command, server.command],
        ["args-changed", old.args.join(" "), server.args.join(" ")],
        ["url-changed", old.url, server.url],
        ["package-changed", old.package && formatPackage(old.package), server.package && formatPackage(server.package)],
    ];
    const changes = fields
        .filter(([, before, after]) => before !== after)
        .map(([kind, before, after]) => makeChange(kind, server.id, null, before, after));

    changes.push(...diffKeyed("env", server.id, old.env, server.env));
    changes.push(...diffKeyed("header", server.id, old.headers, server.headers));
    return changes;
}

// Values are fingerprints, so "changed" means rotated or edited without revealing either side.
function diffKeyed(
    prefix: "env" | "header",
    id: string,
    before: Record<string, string>,
    after: Record<string, string>,
): Change[] {
    const changes: Change[] = [];
    for (const [key, value] of Object.entries(after)) {
        const old = before[key];
        if (old === undefined) {
            changes.push(makeChange(`${prefix}-added`, id, key, null, null));
        } else if (old !== value) {
            changes.push(makeChange(`${prefix}-changed`, id, key, old, value));
        }
    }
    for (const key of Object.keys(before)) {
        if (!(key in after)) {
            changes.push(makeChange(`${prefix}-removed`, id, key, null, null));
        }
    }
    return changes;
}

function makeChange(
    kind: ChangeKind,
    server: string,
    key: string | null,
    before: string | null,
    after: string | null,
): Change {
    return { kind, server, key, before, after, severity: severityByKind[kind] };
}

function describe(server: Server): string {
    if (server.url) {
        return server.url;
    }
    if (server.command) {
        return [server.command, ...server.args].join(" ");
    }
    return server.package ? formatPackage(server.package) : server.name;
}
