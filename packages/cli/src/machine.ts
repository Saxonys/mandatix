import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
    auditSettings,
    buildSnapshot,
    NoServersError,
    parseConfig,
    parseYamlConfig,
    type Server,
    type SettingsFormat,
    type Snapshot,
    type Violation,
} from "@mandatix/core";

export interface ClientConfig {
    client: string;
    // A file, or a folder whose .json / .yaml files are each read.
    file: string;
    // How to read MCP servers from it, if it can hold any.
    servers: "json" | "yaml" | "none";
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

const clineExtension = path.join("globalStorage", "saoudrizwan.claude-dev", "settings", "cline_mcp_settings.json");

// Where each client keeps its per-user config. Paths come from each client's docs.
export function listClientConfigs(env: Environment): ClientConfig[] {
    const { home } = env;
    const appConfig = appConfigDir(env);
    const vscodeUser = path.join(appConfig, "Code", "User");
    const zedConfig = env.platform === "win32" ? path.join(appConfig, "Zed") : path.join(xdgConfigDir(env), "zed");
    const json = (client: string, file: string, settings: SettingsFormat | null = null): ClientConfig => ({
        client,
        file,
        servers: "json",
        settings,
    });
    return [
        json("Claude Code", path.join(home, ".claude.json")),
        {
            client: "Claude Code",
            file: path.join(home, ".claude", "settings.json"),
            servers: "none",
            settings: "claude",
        },
        json("Claude Desktop", path.join(appConfig, "Claude", "claude_desktop_config.json")),
        json("Cursor", path.join(home, ".cursor", "mcp.json")),
        json("VS Code", path.join(vscodeUser, "mcp.json")),
        json("VS Code", path.join(vscodeUser, "settings.json"), "vscode"),
        json("Cline", path.join(vscodeUser, clineExtension), "cline"),
        json("Cline CLI", path.join(home, ".cline", "data", "settings", "cline_mcp_settings.json"), "cline"),
        json("Windsurf", path.join(home, ".codeium", "windsurf", "mcp_config.json")),
        json("Zed", path.join(zedConfig, "settings.json")),
        { client: "Continue", file: path.join(home, ".continue", "config.yaml"), servers: "yaml", settings: null },
        { client: "Continue", file: path.join(home, ".continue", "mcpServers"), servers: "yaml", settings: null },
        json("JetBrains Junie", path.join(home, ".junie", "mcp", "mcp.json")),
        json("Kiro", path.join(home, ".kiro", "settings", "mcp.json")),
        json("Amazon Q", path.join(home, ".aws", "amazonq", "mcp.json")),
        json("Gemini CLI", path.join(home, ".gemini", "settings.json")),
        { client: "Codex", file: path.join(home, ".codex", "config.toml"), servers: "none", settings: "codex" },
    ];
}

function appConfigDir(env: Environment): string {
    switch (env.platform) {
        case "win32":
            return env.appData ?? path.join(env.home, "AppData", "Roaming");
        case "darwin":
            return path.join(env.home, "Library", "Application Support");
        default:
            return xdgConfigDir(env);
    }
}

function xdgConfigDir({ home, xdgConfig }: Environment): string {
    return xdgConfig ?? path.join(home, ".config");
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
    for (const config of listClientConfigs(env).flatMap(expandFolder)) {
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

// Continue reads one file per server from ~/.continue/mcpServers, in YAML or JSON.
function expandFolder(config: ClientConfig): ClientConfig[] {
    if (!existsSync(config.file) || !statSync(config.file).isDirectory()) {
        return [config];
    }
    return readdirSync(config.file)
        .filter((name) => /\.(ya?ml|json)$/i.test(name))
        .sort()
        .map((name) => ({
            ...config,
            file: path.join(config.file, name),
            servers: name.toLowerCase().endsWith(".json") ? "json" : "yaml",
        }));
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

// A file with no MCP section (a fresh "{}" or a settings file) is skipped; a file that
// doesn't parse still fails loudly, because a broken config is worth knowing about.
function readClientServers(config: ClientConfig, text: string, source: string): Server[] {
    if (config.servers === "none") {
        return [];
    }
    try {
        return config.servers === "yaml" ? parseYamlConfig(text, source) : parseConfig(text, source);
    } catch (error) {
        if (error instanceof NoServersError) {
            return [];
        }
        throw error;
    }
}
