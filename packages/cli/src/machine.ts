import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
    auditSettings,
    buildSnapshot,
    NoServersError,
    parseConfig,
    type Server,
    type SettingsFormat,
    type Snapshot,
    type Violation,
} from "@mandatix/core";

export interface ClientConfig {
    client: string;
    file: string;
    // Whether the file can hold MCP servers, and whether it's fine for it to hold none.
    servers: "required" | "optional" | "none";
    // Which permission switches to check in this file, if any.
    settings: SettingsFormat | null;
}

export interface MachineScan {
    snapshot: Snapshot;
    findings: Violation[];
    found: { client: string; source: string; servers: number; audited: boolean }[];
}

interface Environment {
    home: string;
    platform: NodeJS.Platform;
    appData: string | undefined;
    xdgConfig: string | undefined;
}

// Where each client keeps its per-user config. Paths come from each client's docs.
export function listClientConfigs(env: Environment): ClientConfig[] {
    const { home } = env;
    const appConfig = appConfigDir(env);
    const vscodeUser = path.join(appConfig, "Code", "User");
    return [
        { client: "Claude Code", file: path.join(home, ".claude.json"), servers: "optional", settings: null },
        {
            client: "Claude Code",
            file: path.join(home, ".claude", "settings.json"),
            servers: "none",
            settings: "claude",
        },
        {
            client: "Claude Desktop",
            file: path.join(appConfig, "Claude", "claude_desktop_config.json"),
            servers: "optional",
            settings: null,
        },
        { client: "Cursor", file: path.join(home, ".cursor", "mcp.json"), servers: "required", settings: null },
        { client: "VS Code", file: path.join(vscodeUser, "mcp.json"), servers: "required", settings: null },
        { client: "VS Code", file: path.join(vscodeUser, "settings.json"), servers: "optional", settings: "vscode" },
        {
            client: "Windsurf",
            file: path.join(home, ".codeium", "windsurf", "mcp_config.json"),
            servers: "required",
            settings: null,
        },
        {
            client: "Gemini CLI",
            file: path.join(home, ".gemini", "settings.json"),
            servers: "optional",
            settings: null,
        },
        { client: "Codex", file: path.join(home, ".codex", "config.toml"), servers: "none", settings: "codex" },
    ];
}

function appConfigDir({ home, platform, appData, xdgConfig }: Environment): string {
    switch (platform) {
        case "win32":
            return appData ?? path.join(home, "AppData", "Roaming");
        case "darwin":
            return path.join(home, "Library", "Application Support");
        default:
            return xdgConfig ?? path.join(home, ".config");
    }
}

export function currentEnvironment(): Environment {
    return {
        home: os.homedir(),
        platform: process.platform,
        appData: process.env.APPDATA,
        xdgConfig: process.env.XDG_CONFIG_HOME,
    };
}

// Reports show "~/.cursor/mcp.json" rather than a full path with the user's name in it.
export function displayPath(file: string, home: string): string {
    const relative = path.relative(home, file);
    const inHome = !relative.startsWith("..") && !path.isAbsolute(relative);
    return (inHome ? `~/${relative}` : file).replaceAll("\\", "/");
}

export function scanMachine(env: Environment): MachineScan {
    const servers: Server[] = [];
    const findings: Violation[] = [];
    const found: MachineScan["found"] = [];
    for (const config of listClientConfigs(env)) {
        if (!existsSync(config.file)) {
            continue;
        }
        const source = displayPath(config.file, env.home);
        const text = readFileSync(config.file, "utf8");
        const parsed = readClientServers(config, text, source);
        const audited = config.settings !== null;
        if (config.settings) {
            findings.push(...auditSettings(text, source, config.settings));
        }
        if (parsed.length === 0 && !audited) {
            continue;
        }
        servers.push(...parsed.map((server) => hideHome(server, env.home)));
        found.push({ client: config.client, source, servers: parsed.length, audited });
    }
    return { snapshot: buildSnapshot(servers), findings, found };
}

// Local commands often point into the user's home ("C:\Users\me\...\python.exe").
// Not a secret, but it exposes the username and folder layout in shared reports.
export function hideHome(server: Server, home: string): Server {
    const pattern = new RegExp(escapeRegex(home).replace(/\\\\|\//g, "[\\\\/]"), "gi");
    const replace = (value: string): string => value.replace(pattern, "~");
    return {
        ...server,
        command: server.command && replace(server.command),
        args: server.args.map(replace),
    };
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readClientServers(config: ClientConfig, text: string, source: string): Server[] {
    if (config.servers === "none") {
        return [];
    }
    try {
        return parseConfig(text, source);
    } catch (error) {
        if (config.servers === "optional" && error instanceof NoServersError) {
            return [];
        }
        throw error;
    }
}
