import path from "node:path";

import { parse as parseYaml } from "yaml";

import type { Change } from "./diff.ts";
import { PolicyError } from "./errors.ts";
import type { Server, Severity, Snapshot } from "./types.ts";

export const ruleIds = [
    "server-denied",
    "server-not-allowed",
    "command-not-allowed",
    "endpoint-not-allowed",
    "endpoint-insecure",
    "package-denied",
    "package-unpinned",
    "image-not-digest-pinned",
    "env-denied",
    "claude-bypass-permissions",
    "claude-broad-allow",
    "claude-auto-approve-project-servers",
    "vscode-auto-approve-tools",
    "vscode-workspace-trust-off",
    "codex-no-approval",
    "codex-full-access",
    "cline-auto-approve-tools",
    "ignore-expired",
] as const;

export type RuleId = (typeof ruleIds)[number];

export interface Violation {
    rule: RuleId;
    server: string;
    severity: Severity;
    message: string;
}

// An accepted exception. `server` matches a server name or full id; null matches any.
export interface Ignore {
    rule: RuleId;
    server: string | null;
    reason: string;
    expires: string | null;
}

export interface IgnoredViolation extends Violation {
    reason: string;
}

export interface Policy {
    servers: { allow: string[]; deny: string[] };
    commands: { allow: string[] };
    endpoints: { allow: string[] };
    packages: { requirePinned: boolean; requireDigest: boolean; deny: string[] };
    env: { deny: string[] };
    ignore: Ignore[];
    failOn: Severity;
}

// Empty allow lists mean "anything goes"; the defaults only enforce pinning and https.
export const defaultPolicy: Policy = {
    servers: { allow: [], deny: [] },
    commands: { allow: [] },
    endpoints: { allow: [] },
    packages: { requirePinned: true, requireDigest: false, deny: [] },
    env: { deny: [] },
    ignore: [],
    failOn: "high",
};

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

const severityRank: Record<Severity, number> = { low: 1, medium: 2, high: 3 };
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function parsePolicy(text: string): Policy {
    const raw: unknown = parseYaml(text) ?? {};
    const root = readSection(raw, "policy", [
        "version",
        "servers",
        "commands",
        "endpoints",
        "packages",
        "env",
        "ignore",
        "fail_on",
    ]);
    if (root.version !== undefined && root.version !== 1) {
        throw new PolicyError(`version must be 1, got ${String(root.version)}`);
    }
    const servers = readSection(root.servers, "servers", ["allow", "deny"]);
    const commands = readSection(root.commands, "commands", ["allow"]);
    const endpoints = readSection(root.endpoints, "endpoints", ["allow"]);
    const packages = readSection(root.packages, "packages", ["require_pinned", "require_digest", "deny"]);
    const env = readSection(root.env, "env", ["deny"]);
    return {
        servers: { allow: readList(servers.allow, "servers.allow"), deny: readList(servers.deny, "servers.deny") },
        commands: { allow: readList(commands.allow, "commands.allow") },
        endpoints: { allow: readList(endpoints.allow, "endpoints.allow") },
        packages: {
            requirePinned: readBool(
                packages.require_pinned,
                "packages.require_pinned",
                defaultPolicy.packages.requirePinned,
            ),
            requireDigest: readBool(
                packages.require_digest,
                "packages.require_digest",
                defaultPolicy.packages.requireDigest,
            ),
            deny: readList(packages.deny, "packages.deny"),
        },
        env: { deny: readList(env.deny, "env.deny") },
        ignore: readIgnores(root.ignore),
        failOn: readSeverity(root.fail_on, "fail_on"),
    };
}

function readIgnores(value: unknown): Ignore[] {
    if (value === undefined || value === null) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new PolicyError("ignore must be a list");
    }
    return value.map((entry, index) => {
        const where = `ignore[${index}]`;
        const raw = readSection(entry, where, ["rule", "server", "reason", "expires"]);
        if (!ruleIds.includes(raw.rule as RuleId)) {
            throw new PolicyError(`${where}.rule "${String(raw.rule)}" is not a known rule`);
        }
        if (typeof raw.reason !== "string" || !raw.reason.trim()) {
            throw new PolicyError(`${where}.reason is required, so the exception explains itself`);
        }
        if (raw.server !== undefined && typeof raw.server !== "string") {
            throw new PolicyError(`${where}.server must be a string`);
        }
        if (raw.expires !== undefined && (typeof raw.expires !== "string" || !isoDate.test(raw.expires))) {
            throw new PolicyError(`${where}.expires must be a date like "2027-03-01"`);
        }
        return {
            rule: raw.rule as RuleId,
            server: raw.server ?? null,
            reason: raw.reason.trim(),
            expires: raw.expires ?? null,
        };
    });
}

// Expired ignores stop applying and are reported, so exceptions can't quietly live forever.
export function applyIgnores(
    violations: Violation[],
    ignores: Ignore[],
    today: string,
): { violations: Violation[]; ignored: IgnoredViolation[] } {
    const active = ignores.filter((ignore) => ignore.expires === null || ignore.expires >= today);
    const kept: Violation[] = [];
    const ignored: IgnoredViolation[] = [];
    for (const violation of violations) {
        const match = active.find((ignore) => ignoreMatches(ignore, violation));
        if (match) {
            ignored.push({ ...violation, reason: match.reason });
        } else {
            kept.push(violation);
        }
    }
    for (const ignore of ignores.filter((entry) => !active.includes(entry))) {
        kept.push({
            rule: "ignore-expired",
            server: ignore.server ?? "*",
            severity: "low",
            message: `ignore for ${ignore.rule} expired on ${ignore.expires} ("${ignore.reason}")`,
        });
    }
    return { violations: kept, ignored };
}

function ignoreMatches(ignore: Ignore, violation: Violation): boolean {
    if (ignore.rule !== violation.rule) {
        return false;
    }
    return (
        ignore.server === null || violation.server === ignore.server || violation.server.endsWith(`#${ignore.server}`)
    );
}

export function evaluatePolicy(snapshot: Snapshot, policy: Policy): Violation[] {
    return snapshot.servers.flatMap((server) => checkServer(server, policy));
}

function checkServer(server: Server, policy: Policy): Violation[] {
    const found: Violation[] = [];
    const flag = (rule: RuleId, severity: Severity, message: string): void => {
        found.push({ rule, server: server.id, severity, message });
    };

    if (policy.servers.deny.includes(server.name)) {
        flag("server-denied", "high", `server "${server.name}" is on the deny list`);
    } else if (policy.servers.allow.length > 0 && !policy.servers.allow.includes(server.name)) {
        flag("server-not-allowed", "medium", `server "${server.name}" is not on the allow list`);
    }

    if (server.command && policy.commands.allow.length > 0) {
        const command = path.basename(server.command);
        if (!policy.commands.allow.includes(command)) {
            flag("command-not-allowed", "high", `command "${command}" is not on the allow list`);
        }
    }

    if (server.url) {
        const url = new URL(server.url);
        if (url.protocol === "http:" && !localHosts.has(url.hostname)) {
            flag("endpoint-insecure", "high", `${url.host} is reached over plain http`);
        }
        if (
            policy.endpoints.allow.length > 0 &&
            !policy.endpoints.allow.some((pattern) => hostMatches(url.hostname, pattern))
        ) {
            flag("endpoint-not-allowed", "high", `endpoint ${url.host} is not on the allow list`);
        }
    }

    if (server.package) {
        const { name, version } = server.package;
        if (policy.packages.deny.includes(name)) {
            flag("package-denied", "high", `package "${name}" is on the deny list`);
        }
        const unpinned = policy.packages.requirePinned && version === null;
        if (unpinned) {
            flag("package-unpinned", "medium", `package "${name}" is not pinned to an exact version`);
        }
        // A tag can be re-pushed to new content; only a digest guarantees the same image.
        const digestPinned = version?.startsWith("sha256:") ?? false;
        if (policy.packages.requireDigest && server.package.registry === "oci" && !digestPinned && !unpinned) {
            flag("image-not-digest-pinned", "medium", `image "${name}" is not pinned by @sha256 digest`);
        }
    }

    for (const key of Object.keys(server.env)) {
        if (policy.env.deny.includes(key)) {
            flag("env-denied", "high", `env var ${key} is on the deny list`);
        }
    }
    return found;
}

// "*.example.com" matches subdomains only; anything else is an exact host match.
export function hostMatches(host: string, pattern: string): boolean {
    if (pattern.startsWith("*.")) {
        return host.endsWith(pattern.slice(1));
    }
    return host === pattern;
}

export function shouldFail(changes: Change[], violations: Violation[], failOn: Severity): boolean {
    const threshold = severityRank[failOn];
    return [...changes, ...violations].some((item) => severityRank[item.severity] >= threshold);
}

function readSection(value: unknown, where: string, allowed: string[]): Record<string, unknown> {
    if (value === undefined || value === null) {
        return {};
    }
    if (typeof value !== "object" || Array.isArray(value)) {
        throw new PolicyError(`${where} must be a mapping`);
    }
    const unknownKey = Object.keys(value).find((key) => !allowed.includes(key));
    if (unknownKey) {
        throw new PolicyError(`${where}: unknown key "${unknownKey}" (expected one of ${allowed.join(", ")})`);
    }
    return value as Record<string, unknown>;
}

function readList(value: unknown, where: string): string[] {
    if (value === undefined || value === null) {
        return [];
    }
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
        throw new PolicyError(`${where} must be a list of strings`);
    }
    return value;
}

function readBool(value: unknown, where: string, fallback: boolean): boolean {
    if (value === undefined) {
        return fallback;
    }
    if (typeof value !== "boolean") {
        throw new PolicyError(`${where} must be true or false`);
    }
    return value;
}

function readSeverity(value: unknown, where: string): Severity {
    if (value === undefined) {
        return defaultPolicy.failOn;
    }
    if (value !== "low" && value !== "medium" && value !== "high") {
        throw new PolicyError(`${where} must be low, medium or high`);
    }
    return value;
}
