import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { displayPath, hideHome, listClientConfigs, scanMachine } from "../src/machine.ts";

function writeAt(file: string, content: object | string): void {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
}

describe("listClientConfigs", () => {
    it("uses the platform's app config folder", () => {
        const pick = (platform: NodeJS.Platform, appData?: string): string | undefined =>
            listClientConfigs({ home: "/home/me", platform, appData, xdgConfig: undefined }).find(
                (config) => config.client === "Claude Desktop",
            )?.file;

        assert.equal(
            pick("darwin"),
            path.join("/home/me", "Library", "Application Support", "Claude", "claude_desktop_config.json"),
        );
        assert.equal(pick("linux"), path.join("/home/me", ".config", "Claude", "claude_desktop_config.json"));
        assert.equal(pick("win32", "/roaming"), path.join("/roaming", "Claude", "claude_desktop_config.json"));
    });
});

describe("displayPath", () => {
    it("hides the home folder", () => {
        assert.equal(displayPath(path.join("/home/me", ".cursor", "mcp.json"), "/home/me"), "~/.cursor/mcp.json");
        assert.equal(displayPath("/etc/mcp.json", "/home/me"), "/etc/mcp.json");
    });
});

describe("hideHome", () => {
    it("replaces the home folder in commands and args, any slash style or case", () => {
        const server = {
            id: "a#b",
            source: "a",
            name: "b",
            transport: "stdio" as const,
            command: "C:\\Users\\Me\\Python\\python.exe",
            args: ["c:/users/me/tools/server.py", "--verbose"],
            env: {},
            url: null,
            headers: {},
            package: null,
        };
        const hidden = hideHome(server, "C:\\Users\\Me");
        assert.equal(hidden.command, "~\\Python\\python.exe");
        assert.deepEqual(hidden.args, ["~/tools/server.py", "--verbose"]);
    });
});

describe("scanMachine", () => {
    let home = "";

    before(() => {
        home = mkdtempSync(path.join(tmpdir(), "mandatix-home-"));
    });

    after(() => {
        rmSync(home, { recursive: true, force: true });
    });

    it("finds servers across clients and skips settings files with no MCP section", () => {
        const env = { home, platform: "linux" as const, appData: undefined, xdgConfig: undefined };
        writeAt(path.join(home, ".cursor", "mcp.json"), {
            mcpServers: { github: { command: "npx", args: ["-y", "gh-server@1.0.0"] } },
        });
        writeAt(path.join(home, ".claude.json"), {
            numStartups: 12,
            mcpServers: { fetch: { command: "uvx", args: ["mcp-server-fetch==0.6.2"] } },
            projects: { "/home/me/work/api": { mcpServers: { db: { url: "https://db.example.com/mcp" } } } },
        });
        writeAt(path.join(home, ".gemini", "settings.json"), { theme: "dark" });
        writeAt(
            path.join(home, ".config", "Code", "User", "settings.json"),
            `{ // VS Code allows comments
               "mcp": { "servers": { "docs": { "url": "https://docs.example.com/mcp" } } },
            }`,
        );

        const { snapshot, found } = scanMachine(env);

        assert.deepEqual(
            found.map((entry) => [entry.client, entry.source, entry.servers]),
            [
                ["Claude Code", "~/.claude.json", 2],
                ["Cursor", "~/.cursor/mcp.json", 1],
                ["VS Code", "~/.config/Code/User/settings.json", 1],
            ],
        );
        assert.ok(snapshot.servers.some((server) => server.id === "~/.claude.json#api/db"));
        assert.ok(!JSON.stringify(snapshot).includes(home.replaceAll("\\", "/")));
    });

    it("audits agent permission settings alongside MCP servers", () => {
        const env = { home, platform: "linux" as const, appData: undefined, xdgConfig: undefined };
        writeAt(path.join(home, ".claude", "settings.json"), { permissions: { defaultMode: "bypassPermissions" } });
        writeAt(path.join(home, ".codex", "config.toml"), 'approval_policy = "never"\n');
        writeAt(
            path.join(home, ".config", "Code", "User", "settings.json"),
            '{ "chat.tools.autoApprove": true, "mcp": { "servers": { "docs": { "url": "https://docs.example.com/mcp" } } } }',
        );

        const { findings, found } = scanMachine(env);

        assert.deepEqual(
            findings.map((finding) => `${finding.rule} ${finding.server}`),
            [
                "claude-bypass-permissions ~/.claude/settings.json",
                "vscode-auto-approve-tools ~/.config/Code/User/settings.json",
                "codex-no-approval ~/.codex/config.toml",
            ],
        );
        const codex = found.find((entry) => entry.client === "Codex");
        assert.deepEqual(codex, { client: "Codex", source: "~/.codex/config.toml", servers: 0, audited: true });
    });

    it("finds servers in Zed, Cline, Continue, Junie, Kiro and Amazon Q", () => {
        const env = { home, platform: "linux" as const, appData: undefined, xdgConfig: undefined };
        const server = { command: "npx", args: ["-y", "pkg@1.0.0"] };
        writeAt(path.join(home, ".config", "zed", "settings.json"), { context_servers: { zed: server } });
        writeAt(
            path.join(
                home,
                ".config",
                "Code",
                "User",
                "globalStorage",
                "saoudrizwan.claude-dev",
                "settings",
                "cline_mcp_settings.json",
            ),
            { mcpServers: { cline: { ...server, autoApprove: ["write_file"] } } },
        );
        writeAt(path.join(home, ".continue", "config.yaml"), "mcpServers:\n  - name: continue\n    command: uvx\n");
        writeAt(
            path.join(home, ".continue", "mcpServers", "extra.yaml"),
            "mcpServers:\n  - name: extra\n    command: uvx\n",
        );
        writeAt(path.join(home, ".continue", "mcpServers", "notes.txt"), "not a config");
        writeAt(path.join(home, ".junie", "mcp", "mcp.json"), { mcpServers: { junie: server } });
        writeAt(path.join(home, ".kiro", "settings", "mcp.json"), { mcpServers: { kiro: server } });
        writeAt(path.join(home, ".aws", "amazonq", "mcp.json"), { mcpServers: {} });

        const { snapshot, findings, found } = scanMachine(env);
        const clients = new Set(found.map((entry) => entry.client));

        for (const client of ["Zed", "Cline", "Continue", "JetBrains Junie", "Kiro"]) {
            assert.ok(clients.has(client), client);
        }
        assert.ok(!clients.has("Amazon Q"), "an empty mcpServers file is skipped, not reported");
        for (const name of ["zed", "cline", "continue", "extra", "junie", "kiro"]) {
            assert.ok(
                snapshot.servers.some((entry) => entry.name === name),
                name,
            );
        }
        assert.ok(findings.some((finding) => finding.rule === "cline-auto-approve-tools"));
    });

    it("puts Zed's settings under %APPDATA% on Windows", () => {
        const configs = listClientConfigs({
            home: "C:\\Users\\me",
            platform: "win32",
            appData: "C:\\Roaming",
            xdgConfig: undefined,
        });
        const zed = configs.find((config) => config.client === "Zed");
        assert.equal(zed?.file, path.join("C:\\Roaming", "Zed", "settings.json"));
    });

    it("still fails loudly on a broken dedicated MCP config", () => {
        const env = { home, platform: "linux" as const, appData: undefined, xdgConfig: undefined };
        writeAt(path.join(home, ".cursor", "mcp.json"), "{ not json");
        assert.throws(() => scanMachine(env), /invalid JSON/);
    });
});
