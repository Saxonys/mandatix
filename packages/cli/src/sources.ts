import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { buildSnapshot, parseConfig, type Snapshot } from "@mandatix/core";

// Where MCP configs usually live in a repo. Pass explicit paths to override.
export const knownConfigPaths = [".mcp.json", "mcp.json", ".vscode/mcp.json", ".cursor/mcp.json", "server.json"];

const missingAtRef = 128;

export function findConfigs(): string[] {
    return knownConfigPaths.filter((file) => existsSync(file));
}

export function readWorkingTree(files: string[]): Snapshot {
    return buildSnapshot(files.flatMap((file) => parseConfig(readFileSync(file, "utf8"), file)));
}

// Reads the same files as they were at a git ref, so a PR can be compared
// against its base branch without storing any baseline.
export function readAtRef(ref: string, files: string[]): Snapshot {
    const servers = files.flatMap((file) => {
        const text = gitShow(ref, file);
        return text === null ? [] : parseConfig(text, file);
    });
    return buildSnapshot(servers);
}

function gitShow(ref: string, file: string): string | null {
    try {
        return execFileSync("git", ["show", `${ref}:${file}`], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        });
    } catch (error) {
        if ((error as { status?: number }).status === missingAtRef) {
            return null;
        }
        throw error;
    }
}
