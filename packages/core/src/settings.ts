import { ConfigParseError } from "./errors.ts";
import { stripJsonc } from "./jsonc.ts";
import type { RuleId, Violation } from "./policy.ts";
import type { Severity } from "./types.ts";

export type SettingsFormat = "claude" | "vscode" | "codex" | "cline";

type Json = Record<string, unknown>;

// Allow-list entries that let any shell command run without a prompt.
const unrestrictedShell = new Set(["Bash", "Bash(*)", "Bash(*:*)"]);

// Checks the switches in an AI client's own settings that let an agent act without
// asking: auto-approval, bypass modes and disabled trust prompts.
export function auditSettings(text: string, source: string, format: SettingsFormat): Violation[] {
    const found: Violation[] = [];
    const flag = (rule: RuleId, severity: Severity, message: string): void => {
        found.push({ rule, server: source, severity, message });
    };
    switch (format) {
        case "claude":
            auditClaude(parseSettingsJson(text, source), flag);
            break;
        case "vscode":
            auditVsCode(parseSettingsJson(text, source), flag);
            break;
        case "codex":
            auditCodex(readTomlTopLevel(text), flag);
            break;
        case "cline":
            auditCline(parseSettingsJson(text, source), source, found);
            break;
    }
    return found;
}

// Cline lists auto-approved tools per server, so each server gets its own finding and
// can be ignored on its own.
function auditCline(settings: Json, source: string, found: Violation[]): void {
    const servers = isObject(settings.mcpServers) ? settings.mcpServers : {};
    for (const [name, server] of Object.entries(servers)) {
        const tools = isObject(server) && Array.isArray(server.autoApprove) ? server.autoApprove : [];
        if (tools.length === 0) {
            continue;
        }
        found.push({
            rule: "cline-auto-approve-tools",
            server: `${source}#${name}`,
            severity: "medium",
            message: `${tools.length} tool(s) run without asking: ${tools.join(", ")}`,
        });
    }
}

type Flag = (rule: RuleId, severity: Severity, message: string) => void;

function auditClaude(settings: Json, flag: Flag): void {
    const permissions = isObject(settings.permissions) ? settings.permissions : {};
    if (permissions.defaultMode === "bypassPermissions") {
        flag(
            "claude-bypass-permissions",
            "high",
            "permissions.defaultMode is bypassPermissions: every tool call runs without asking",
        );
    }
    const allow = Array.isArray(permissions.allow) ? permissions.allow : [];
    const shell = allow.find((entry) => typeof entry === "string" && unrestrictedShell.has(entry));
    if (shell) {
        flag("claude-broad-allow", "high", `permissions.allow has "${shell}": any shell command runs without asking`);
    }
    if (settings.enableAllProjectMcpServers === true) {
        flag(
            "claude-auto-approve-project-servers",
            "medium",
            "enableAllProjectMcpServers is on: MCP servers from any project's .mcp.json start without review",
        );
    }
}

function auditVsCode(settings: Json, flag: Flag): void {
    const autoApprove = ["chat.tools.autoApprove", "chat.tools.global.autoApprove"].find(
        (key) => settings[key] === true,
    );
    if (autoApprove) {
        flag("vscode-auto-approve-tools", "high", `${autoApprove} is on: agent tool calls run without confirmation`);
    }
    if (settings["security.workspace.trust.enabled"] === false) {
        flag(
            "vscode-workspace-trust-off",
            "medium",
            "security.workspace.trust.enabled is off: untrusted folders get full access",
        );
    }
}

function auditCodex(settings: Map<string, string>, flag: Flag): void {
    if (settings.get("approval_policy") === "never") {
        flag("codex-no-approval", "high", 'approval_policy is "never": commands run without asking');
    }
    if (settings.get("sandbox_mode") === "danger-full-access") {
        flag("codex-full-access", "high", 'sandbox_mode is "danger-full-access": no sandbox around commands');
    }
}

function parseSettingsJson(text: string, source: string): Json {
    let parsed: unknown;
    try {
        parsed = JSON.parse(stripJsonc(text));
    } catch (error) {
        throw new ConfigParseError(`${source}: invalid JSON (${(error as SyntaxError).message})`);
    }
    if (!isObject(parsed)) {
        throw new ConfigParseError(`${source}: top level must be an object`);
    }
    return parsed;
}

// Codex's config.toml only needs its top-level string keys here, so a full TOML parser
// would be a dependency for two lines. Reading stops at the first [table].
function readTomlTopLevel(text: string): Map<string, string> {
    const values = new Map<string, string>();
    for (const line of text.split(/\r?\n/)) {
        if (/^\s*\[/.test(line)) {
            break;
        }
        const match = line.match(/^\s*([\w-]+)\s*=\s*["']([^"']*)["']/);
        if (match?.[1] && match[2] !== undefined) {
            values.set(match[1], match[2]);
        }
    }
    return values;
}

function isObject(value: unknown): value is Json {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
