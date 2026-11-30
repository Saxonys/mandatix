import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildSnapshot, NoServersError, parseConfig, type Server, type Snapshot } from "@mandatix/core";

export interface ClientConfig {
    client: string;
    file: string;
    // General settings files may have no MCP section at all; that's not an error.
    optional: boolean;
}

export interface MachineScan {
    snapshot: Snapshot;
    found: { client: string; source: string; servers: number }[];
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
    return [
        { client: "Claude Code", file: path.join(home, ".claude.json"), optional: true },
        {
            client: "Claude Desktop",
            file: path.join(appConfig, "Claude", "claude_desktop_config.json"),
            optional: true,
        },
        { client: "Cursor", file: path.join(home, ".cursor", "mcp.json"), optional: false },
        { client: "VS Code", file: path.join(appConfig, "Code", "User", "mcp.json"), optional: false },
        { client: "VS Code", file: path.join(appConfig, "Code", "User", "settings.json"), optional: true },
        { client: "Windsurf", file: path.join(home, ".codeium", "windsurf", "mcp_config.json"), optional: false },
        { client: "Gemini CLI", file: path.join(home, ".gemini", "settings.json"), optional: true },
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
    const found: MachineScan["found"] = [];
    for (const config of listClientConfigs(env)) {
        if (!existsSync(config.file)) {
            continue;
        }
        const source = displayPath(config.file, env.home);
        const parsed = readClientConfig(config, source);
        if (parsed.length === 0) {
            continue;
        }
        servers.push(...parsed.map((server) => hideHome(server, env.home)));
        found.push({ client: config.client, source, servers: parsed.length });
    }
    return { snapshot: buildSnapshot(servers), found };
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

function readClientConfig(config: ClientConfig, source: string): Server[] {
    try {
        return parseConfig(readFileSync(config.file, "utf8"), source);
    } catch (error) {
        if (config.optional && error instanceof NoServersError) {
            return [];
        }
        throw error;
    }
}
