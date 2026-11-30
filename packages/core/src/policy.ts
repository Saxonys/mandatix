import path from "node:path";

import { parse as parseYaml } from "yaml";

import type { Change } from "./diff.ts";
import { PolicyError } from "./errors.ts";
import type { Server, Severity, Snapshot } from "./types.ts";

export interface Policy {
    servers: { allow: string[]; deny: string[] };
    commands: { allow: string[] };
    endpoints: { allow: string[] };
    packages: { requirePinned: boolean; deny: string[] };
    env: { deny: string[] };
    failOn: Severity;
}

export type RuleId =
    | "server-denied"
    | "server-not-allowed"
    | "command-not-allowed"
    | "endpoint-not-allowed"
    | "endpoint-insecure"
    | "package-denied"
    | "package-unpinned"
    | "env-denied";

export interface Violation {
    rule: RuleId;
    server: string;
    severity: Severity;
    message: string;
}

// Empty allow lists mean "anything goes"; the defaults only enforce pinning and https.
export const defaultPolicy: Policy = {
    servers: { allow: [], deny: [] },
    commands: { allow: [] },
    endpoints: { allow: [] },
    packages: { requirePinned: true, deny: [] },
    env: { deny: [] },
    failOn: "high",
};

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
        "fail_on",
    ]);
    if (root.version !== undefined && root.version !== 1) {
        throw new PolicyError(`version must be 1, got ${String(root.version)}`);
    }
    const servers = readSection(root.servers, "servers", ["allow", "deny"]);
    const commands = readSection(root.commands, "commands", ["allow"]);
    const endpoints = readSection(root.endpoints, "endpoints", ["allow"]);
    const packages = readSection(root.packages, "packages", ["require_pinned", "deny"]);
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
            deny: readList(packages.deny, "packages.deny"),
        },
        env: { deny: readList(env.deny, "env.deny") },
        failOn: readSeverity(root.fail_on, "fail_on"),
    };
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
        if (policy.packages.requirePinned && version === null) {
            flag("package-unpinned", "medium", `package "${name}" is not pinned to an exact version`);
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
