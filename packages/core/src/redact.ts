import { createHash } from "node:crypto";

import type { Server } from "./types.ts";

const secretName = /token|secret|passw(or)?d|api[_-]?key|auth|credential|private[_-]?key|session|cookie/i;

const knownTokens = [
    /^sk-[A-Za-z0-9_-]{16,}$/,
    /^(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}$/,
    /^github_pat_[A-Za-z0-9_]{20,}$/,
    /^xox[abposr]-[A-Za-z0-9-]{10,}$/,
    /^AKIA[0-9A-Z]{16}$/,
    /^AIza[0-9A-Za-z_-]{30,}$/,
    /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    /^Bearer\s+\S+$/i,
];

const minEntropyLength = 20;
const entropyThreshold = 3.5;
const fingerprintLength = 12;
const webUrl = /^(https?|wss?):\/\//i;
const fingerprintMark = /REDACTED_[0-9a-f]{12}/g;

// Characters that show up in paths, package specs and image refs but rarely in tokens.
// Excluding them keeps "@scope/pkg@1.2.3" or "/home/me/projects" from being scrubbed.
const notTokenLike = /[\s/\\@:.]/;

export function fingerprint(value: string): string {
    return createHash("sha256").update(value).digest("hex").slice(0, fingerprintLength);
}

export function redactValue(value: string): string {
    return `REDACTED_${fingerprint(value)}`;
}

export function isSecretName(name: string): boolean {
    return secretName.test(name);
}

export function looksSecret(value: string): boolean {
    if (knownTokens.some((pattern) => pattern.test(value))) {
        return true;
    }
    if (value.length < minEntropyLength || notTokenLike.test(value)) {
        return false;
    }
    // Long kebab-case names ("mcp-server-sequential-thinking") are high entropy too;
    // real tokens almost always mix letters and digits.
    if (!/\d/.test(value) || !/[a-z]/i.test(value)) {
        return false;
    }
    return shannonEntropy(value) >= entropyThreshold;
}

function shannonEntropy(value: string): number {
    const counts = new Map<string, number>();
    for (const char of value) {
        counts.set(char, (counts.get(char) ?? 0) + 1);
    }
    let entropy = 0;
    for (const count of counts.values()) {
        const share = count / value.length;
        entropy -= share * Math.log2(share);
    }
    return entropy;
}

export function redactUrl(raw: string): string {
    if (!webUrl.test(raw) || !URL.canParse(raw)) {
        return looksSecret(raw) ? redactValue(raw) : raw;
    }
    const url = new URL(raw);
    let changed = false;
    if (url.username || url.password) {
        url.username = "";
        url.password = "";
        changed = true;
    }
    for (const [key, value] of url.searchParams) {
        if (isSecretName(key) || looksSecret(value)) {
            url.searchParams.set(key, redactValue(value));
            changed = true;
        }
    }
    // Re-serializing percent-encodes placeholders like "{organization}", so only do it
    // when something was actually removed.
    return changed ? url.toString() : raw;
}

// Args are scrubbed in three shapes: "--api-key=abc", "--api-key abc", and bare tokens.
// An arg with spaces is usually a whole shell command ("bash -c '...'"), so its words
// get the same treatment one by one.
export function redactArgs(args: string[]): string[] {
    return redactWords(args).map((arg) => (/\s/.test(arg) ? redactWords(arg.split(/\s+/)).join(" ") : arg));
}

function redactWords(args: string[]): string[] {
    const redacted: string[] = [];
    let previous = "";
    for (const arg of args) {
        redacted.push(redactArg(arg, previous));
        previous = arg;
    }
    return redacted;
}

function redactArg(arg: string, previous: string): string {
    if (previous.startsWith("-") && !previous.includes("=") && isSecretName(previous)) {
        return redactValue(arg);
    }
    const flag = arg.match(/^(--?[\w-]+)=(.*)$/s);
    if (flag?.[1] && flag[2] !== undefined) {
        const [, name, value] = flag;
        const secret = isSecretName(name) || looksSecret(value);
        return secret ? `${name}=${redactValue(value)}` : `${name}=${redactUrl(value)}`;
    }
    return redactUrl(arg);
}

// Values are never kept, only a fingerprint so a rotation still shows up as a change.
export function fingerprintValues(values: Record<string, string>): Record<string, string> {
    const sorted = Object.keys(values).sort();
    return Object.fromEntries(sorted.map((key) => [key, fingerprint(values[key] ?? "")]));
}

// For teams that don't want even a truncated hash of a short secret in their logs.
// The trade-off: a rotated token no longer shows up as a change.
export function withoutFingerprints(server: Server): Server {
    const plain = (value: string): string => value.replace(fingerprintMark, "REDACTED");
    const hide = (values: Record<string, string>): Record<string, string> =>
        Object.fromEntries(Object.keys(values).map((key) => [key, "REDACTED"]));
    return {
        ...server,
        args: server.args.map(plain),
        url: server.url && plain(server.url),
        env: hide(server.env),
        headers: hide(server.headers),
    };
}
