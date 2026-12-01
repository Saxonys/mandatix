import type { Change, IgnoredViolation, Severity, Violation } from "@mandatix/core";

const palette = {
    teal: [13, 148, 136],
    amber: [217, 119, 6],
    crimson: [225, 29, 72],
    slate: [148, 163, 184],
} as const;

type Color = keyof typeof palette;

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

const severityColor: Record<Severity, Color> = { low: "slate", medium: "amber", high: "crimson" };
const severityMarker: Record<Severity, string> = { low: "[*]", medium: "[!]", high: "[-]" };

export function paint(color: Color, text: string): string {
    if (!useColor) {
        return text;
    }
    const [red, green, blue] = palette[color];
    return `\x1b[38;2;${red};${green};${blue}m${text}\x1b[0m`;
}

export function formatChange(change: Change): string {
    const marker = paint(severityColor[change.severity], severityMarker[change.severity]);
    const subject = change.key ? `${change.server} ${change.key}` : change.server;
    const detail =
        change.before !== null && change.after !== null ? `\n      ${change.before}\n    → ${change.after}` : "";
    return `${marker} ${change.kind.padEnd(18)} ${subject}${detail}`;
}

export function formatViolation(violation: Violation): string {
    const marker = paint(severityColor[violation.severity], severityMarker[violation.severity]);
    return `${marker} ${violation.rule.padEnd(20)} ${violation.server}: ${violation.message}`;
}

export function formatIgnored(ignored: IgnoredViolation): string {
    return paint("slate", `[*] ignored ${ignored.rule} ${ignored.server}: ${ignored.reason}`);
}

export function formatSummary(changes: Change[], violations: Violation[], failed: boolean): string {
    const counts = `${changes.length} change(s), ${violations.length} violation(s)`;
    return failed ? paint("crimson", `[-] ${counts}`) : paint("teal", `[+] ${counts}`);
}
