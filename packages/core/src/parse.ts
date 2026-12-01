import { parse as parseYaml } from "yaml";

import { ConfigParseError, NoServersError } from "./errors.ts";
import { stripJsonc } from "./jsonc.ts";
import { inferPackage, parseImageRef, parseNpmSpec, parsePypiSpec } from "./packages.ts";
import { fingerprintValues, redactArgs, redactUrl } from "./redact.ts";
import type { PackageRef, Server, Snapshot, Transport } from "./types.ts";

type Json = Record<string, unknown>;

// Accepts every shape we've seen in the wild:
//   { "mcpServers": {...} }            Claude Desktop, Cursor, Windsurf, Gemini CLI, Claude Code,
//                                      Cline, Junie, Kiro, Amazon Q
//   { "servers": {...} }               VS Code mcp.json
//   { "mcp": { "servers": {...} } }    VS Code settings.json
//   { "context_servers": {...} }       Zed settings.json
//   { "projects": { "<path>": { "mcpServers": {...} } } }   Claude Code's per-project servers
//   server.json with "packages" and/or "remotes"            MCP registry manifests
// Everything returned is already redacted.
export function parseConfig(text: string, source: string): Server[] {
    return readServers(parseJson(text, source), source);
}

// Continue keeps its config in YAML, with mcpServers as a list of { name, command, ... }.
export function parseYamlConfig(text: string, source: string): Server[] {
    let parsed: unknown;
    try {
        parsed = parseYaml(text);
    } catch (error) {
        throw new ConfigParseError(`${source}: invalid YAML (${(error as Error).message.split("\n")[0]})`);
    }
    if (!isObject(parsed)) {
        throw new NoServersError(`${source}: no mcpServers found`);
    }
    if (!Array.isArray(parsed.mcpServers)) {
        return readServers(parsed, source);
    }
    const named = parsed.mcpServers.map((entry, index) => {
        const name = isObject(entry) ? entry.name : undefined;
        if (typeof name !== "string" || !name) {
            throw new ConfigParseError(`${source}: mcpServers[${index}].name is required`);
        }
        return [name, entry] as const;
    });
    return readServers({ mcpServers: Object.fromEntries(named) }, source);
}

function readServers(root: Json, source: string): Server[] {
    const serverMaps = findServerMaps(root);
    if (serverMaps.length > 0) {
        return serverMaps.flatMap(([prefix, servers]) =>
            Object.entries(servers).map(([name, raw]) => readClientServer(source, `${prefix}${name}`, raw)),
        );
    }
    if (Array.isArray(root.packages) || Array.isArray(root.remotes)) {
        return readManifest(source, root);
    }
    throw new NoServersError(`${source}: expected "mcpServers", "servers", "context_servers", "packages" or "remotes"`);
}

// Returns [name prefix, server map] pairs. Project servers are prefixed with the
// project's folder name so two projects can each have a "github" server.
function findServerMaps(root: Json): [string, Json][] {
    const maps: [string, Json][] = [];
    const nested = isObject(root.mcp) ? root.mcp.servers : undefined;
    for (const candidate of [root.mcpServers, root.servers, nested]) {
        if (isObject(candidate)) {
            maps.push(["", candidate]);
        }
    }
    if (isObject(root.context_servers)) {
        maps.push(["", zedServers(root.context_servers)]);
    }
    if (!isObject(root.projects)) {
        return maps;
    }
    for (const [project, settings] of Object.entries(root.projects)) {
        if (isObject(settings) && isObject(settings.mcpServers)) {
            maps.push([`${projectName(project)}/`, settings.mcpServers]);
        }
    }
    return maps;
}

// Zed writes either { "command": "npx", "args": [...] } or the older
// { "command": { "path": "npx", "args": [...] } }. Servers installed as Zed extensions
// have neither a command nor a url here; the extension launches them, so they're skipped.
function zedServers(servers: Json): Json {
    const normalized: Json = {};
    for (const [name, raw] of Object.entries(servers)) {
        if (!isObject(raw)) {
            continue;
        }
        if (isObject(raw.command)) {
            const { path, args, env } = raw.command;
            normalized[name] = { ...raw, command: path, args, env };
        } else if (raw.command !== undefined || raw.url !== undefined) {
            normalized[name] = raw;
        }
    }
    return normalized;
}

function projectName(projectPath: string): string {
    return projectPath.split(/[\\/]/).filter(Boolean).at(-1) ?? projectPath;
}

export function buildSnapshot(servers: Server[]): Snapshot {
    return { servers: [...servers].sort((a, b) => a.id.localeCompare(b.id)) };
}

function readClientServer(source: string, name: string, raw: unknown): Server {
    const where = `${source}: servers.${name}`;
    if (!isObject(raw)) {
        throw new ConfigParseError(`${where} must be an object`);
    }
    const url = optionalString(raw.url ?? raw.serverUrl, `${where}.url`);
    const command = optionalString(raw.command, `${where}.command`);
    const rawArgs = stringList(raw.args, `${where}.args`);
    if (!url && !command) {
        throw new ConfigParseError(`${where} needs a "command" or a "url"`);
    }
    return {
        id: `${source}#${name}`,
        source,
        name,
        transport: readTransport(raw.type, url),
        command,
        args: redactArgs(rawArgs),
        env: fingerprintValues(stringRecord(raw.env, `${where}.env`)),
        url: url ? redactUrl(url) : null,
        headers: fingerprintValues(stringRecord(raw.headers, `${where}.headers`)),
        package: inferPackage(command, rawArgs),
    };
}

function readTransport(type: unknown, url: string | null): Transport {
    if (type === "sse") {
        return "sse";
    }
    return url ? "http" : "stdio";
}

function readManifest(source: string, root: Json): Server[] {
    const name = optionalString(root.name, `${source}: name`) ?? "server";
    const packages = (root.packages ?? []) as unknown[];
    const remotes = (root.remotes ?? []) as unknown[];
    const fromPackages = packages.map((raw, index) => readManifestPackage(source, name, raw, index));
    const fromRemotes = remotes.map((raw, index) => readManifestRemote(source, name, raw, index));
    return [...fromPackages, ...fromRemotes];
}

function readManifestPackage(source: string, name: string, raw: unknown, index: number): Server {
    const where = `${source}: packages[${index}]`;
    if (!isObject(raw)) {
        throw new ConfigParseError(`${where} must be an object`);
    }
    const identifier = optionalString(raw.identifier, `${where}.identifier`);
    if (!identifier) {
        throw new ConfigParseError(`${where}.identifier is required`);
    }
    const version = optionalString(raw.version, `${where}.version`);
    const declaredEnv = namedEntries(raw.environmentVariables, `${where}.environmentVariables`);
    return {
        id: `${source}#${name}:package-${index}`,
        source,
        name,
        transport: readManifestTransport(isObject(raw.transport) ? raw.transport.type : undefined),
        command: null,
        args: [],
        env: fingerprintValues(Object.fromEntries(declaredEnv.map((key) => [key, ""]))),
        url: null,
        headers: {},
        package: readRegistryPackage(raw.registryType, identifier, version, where),
    };
}

function readManifestTransport(type: unknown): Transport {
    switch (type) {
        case "sse":
            return "sse";
        case "streamable-http":
            return "http";
        default:
            return "stdio";
    }
}

function readRegistryPackage(
    registryType: unknown,
    identifier: string,
    version: string | null,
    where: string,
): PackageRef {
    switch (registryType) {
        case "npm":
            return parseNpmSpec(version ? `${identifier}@${version}` : identifier);
        case "pypi":
            return parsePypiSpec(version ? `${identifier}==${version}` : identifier);
        case "oci":
            return parseImageRef(version ? `${identifier}:${version}` : identifier);
        default:
            throw new ConfigParseError(`${where}.registryType "${String(registryType)}" is not supported`);
    }
}

function readManifestRemote(source: string, name: string, raw: unknown, index: number): Server {
    const where = `${source}: remotes[${index}]`;
    if (!isObject(raw)) {
        throw new ConfigParseError(`${where} must be an object`);
    }
    const url = optionalString(raw.url, `${where}.url`);
    if (!url) {
        throw new ConfigParseError(`${where}.url is required`);
    }
    const headerNames = namedEntries(raw.headers, `${where}.headers`);
    return {
        id: `${source}#${name}:remote-${index}`,
        source,
        name,
        transport: raw.type === "sse" ? "sse" : "http",
        command: null,
        args: [],
        env: {},
        url: redactUrl(url),
        headers: fingerprintValues(Object.fromEntries(headerNames.map((key) => [key, ""]))),
        package: null,
    };
}

function parseJson(text: string, source: string): Json {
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

function isObject(value: unknown): value is Json {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown, where: string): string | null {
    if (value === undefined || value === null) {
        return null;
    }
    if (typeof value !== "string") {
        throw new ConfigParseError(`${where} must be a string`);
    }
    return value;
}

function stringList(value: unknown, where: string): string[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
        throw new ConfigParseError(`${where} must be a list of strings`);
    }
    return value;
}

function stringRecord(value: unknown, where: string): Record<string, string> {
    if (value === undefined) {
        return {};
    }
    if (!isObject(value) || !Object.values(value).every((item) => typeof item === "string")) {
        throw new ConfigParseError(`${where} must map names to strings`);
    }
    return value as Record<string, string>;
}

// server.json declares env vars and headers as [{ "name": "API_KEY", ... }].
function namedEntries(value: unknown, where: string): string[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        throw new ConfigParseError(`${where} must be a list`);
    }
    return value.map((entry, index) => {
        const entryName = isObject(entry) ? entry.name : undefined;
        if (typeof entryName !== "string") {
            throw new ConfigParseError(`${where}[${index}].name must be a string`);
        }
        return entryName;
    });
}
