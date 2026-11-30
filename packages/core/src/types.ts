export type Transport = "stdio" | "http" | "sse";

export type Severity = "low" | "medium" | "high";

export type Registry = "npm" | "pypi" | "oci";

export interface PackageRef {
    registry: Registry;
    name: string;
    // null when the reference floats (no version, a range, or a tag like "latest").
    version: string | null;
}

// A single MCP server after redaction. Nothing in here may hold a raw secret:
// env and header values are reduced to fingerprints, args and urls are scrubbed.
export interface Server {
    id: string;
    source: string;
    name: string;
    transport: Transport;
    command: string | null;
    args: string[];
    env: Record<string, string>;
    url: string | null;
    headers: Record<string, string>;
    package: PackageRef | null;
}

export interface Snapshot {
    servers: Server[];
}
