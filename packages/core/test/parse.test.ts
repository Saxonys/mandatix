import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ConfigParseError, NoServersError } from "../src/errors.ts";
import { inferPackage } from "../src/packages.ts";
import { parseConfig, parseYamlConfig } from "../src/parse.ts";

describe("parseConfig", () => {
    it("reads a client config and never keeps secret values", () => {
        const text = JSON.stringify({
            mcpServers: {
                github: {
                    command: "npx",
                    args: ["-y", "@modelcontextprotocol/server-github@0.6.2"],
                    env: { GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" },
                },
                docs: { type: "sse", url: "https://docs.example.com/sse", headers: { Authorization: "Bearer abc" } },
            },
        });
        const [github, docs] = parseConfig(text, ".mcp.json");

        assert.equal(github?.id, ".mcp.json#github");
        assert.equal(github?.transport, "stdio");
        assert.deepEqual(github?.package, {
            registry: "npm",
            name: "@modelcontextprotocol/server-github",
            version: "0.6.2",
        });
        assert.ok(!JSON.stringify(github).includes("ghp_"));

        assert.equal(docs?.transport, "sse");
        assert.deepEqual(Object.keys(docs?.headers ?? {}), ["Authorization"]);
        assert.ok(!JSON.stringify(docs).includes("Bearer"));
    });

    it("reads VS Code's servers key", () => {
        const [server] = parseConfig(
            JSON.stringify({ servers: { api: { url: "https://x.dev/mcp" } } }),
            ".vscode/mcp.json",
        );
        assert.equal(server?.transport, "http");
    });

    it("reads a server.json manifest", () => {
        const text = JSON.stringify({
            name: "io.github.acme/weather",
            packages: [
                {
                    registryType: "npm",
                    identifier: "@acme/weather",
                    version: "1.0.0",
                    environmentVariables: [{ name: "WEATHER_KEY" }],
                },
            ],
            remotes: [{ type: "streamable-http", url: "https://weather.acme.dev/mcp" }],
        });
        const [pkg, remote] = parseConfig(text, "server.json");
        assert.equal(pkg?.package?.version, "1.0.0");
        assert.deepEqual(Object.keys(pkg?.env ?? {}), ["WEATHER_KEY"]);
        assert.equal(remote?.url, "https://weather.acme.dev/mcp");
    });

    it("explains what is wrong", () => {
        assert.throws(() => parseConfig("{", "a.json"), ConfigParseError);
        assert.throws(() => parseConfig("{}", "a.json"), /expected "mcpServers"/);
        assert.throws(
            () => parseConfig(JSON.stringify({ servers: { x: { command: "node", args: "a" } } }), "a.json"),
            /servers\.x\.args/,
        );
        assert.throws(
            () => parseConfig(JSON.stringify({ servers: { x: {} } }), "a.json"),
            /needs a "command" or a "url"/,
        );
    });
});

describe("inferPackage", () => {
    it("knows npx, uvx and docker", () => {
        assert.deepEqual(inferPackage("npx", ["-y", "some-server"]), {
            registry: "npm",
            name: "some-server",
            version: null,
        });
        assert.deepEqual(inferPackage("uvx", ["mcp-server-fetch==0.6.2"]), {
            registry: "pypi",
            name: "mcp-server-fetch",
            version: "0.6.2",
        });
        assert.deepEqual(
            inferPackage("docker", [
                "run",
                "-i",
                "--rm",
                "-e",
                "GITHUB_TOKEN",
                "ghcr.io/github/github-mcp-server:latest",
            ]),
            { registry: "oci", name: "ghcr.io/github/github-mcp-server", version: null },
        );
        assert.equal(inferPackage("node", ["server.js"]), null);
    });

    it("sees through the Windows cmd /c wrapper", () => {
        assert.deepEqual(inferPackage("cmd", ["/c", "npx", "-y", "@playwright/mcp@0.0.40"]), {
            registry: "npm",
            name: "@playwright/mcp",
            version: "0.0.40",
        });
        assert.equal(inferPackage("C:\\Windows\\System32\\cmd.exe", ["/C", "npx", "-y", "pkg"])?.name, "pkg");
        assert.equal(inferPackage("cmd", ["/c", "echo", "hi"]), null);
    });

    it("handles Windows launcher paths on any OS", () => {
        assert.equal(inferPackage("C:\\Program Files\\nodejs\\npx.cmd", ["-y", "pkg@1.0.0"])?.version, "1.0.0");
    });

    it("treats ranges and tags as unpinned", () => {
        assert.equal(inferPackage("npx", ["pkg@^1.2.0"])?.version, null);
        assert.equal(inferPackage("npx", ["pkg@latest"])?.version, null);
    });
});

describe("parseConfig: Zed", () => {
    it("reads both command shapes and skips extension-managed servers", () => {
        const text = `{
            // Zed settings allow comments
            "context_servers": {
                "github": { "source": "custom", "command": "npx", "args": ["-y", "@acme/gh@1.0.0"] },
                "legacy": { "command": { "path": "uvx", "args": ["mcp-server-fetch"], "env": { "TOKEN": "x" } } },
                "remote": { "url": "https://example.com/mcp" },
                "from-extension": { "source": "extension", "settings": {} }
            },
            "theme": "One Dark",
        }`;
        const servers = parseConfig(text, "~/.config/zed/settings.json");
        assert.deepEqual(
            servers.map((server) => server.name),
            ["github", "legacy", "remote"],
        );
        assert.equal(servers[1]?.package?.name, "mcp-server-fetch");
        assert.deepEqual(Object.keys(servers[1]?.env ?? {}), ["TOKEN"]);
        assert.equal(servers[2]?.transport, "http");
    });
});

describe("parseYamlConfig: Continue", () => {
    it("reads mcpServers as a list of named entries", () => {
        const text = `
name: My config
mcpServers:
  - name: sqlite
    command: uvx
    args: [mcp-server-sqlite, --db-path, /tmp/test.db]
  - name: docs
    type: sse
    url: https://docs.example.com/sse
`;
        const servers = parseYamlConfig(text, "~/.continue/config.yaml");
        assert.deepEqual(
            servers.map((server) => [server.id, server.transport]),
            [
                ["~/.continue/config.yaml#sqlite", "stdio"],
                ["~/.continue/config.yaml#docs", "sse"],
            ],
        );
    });

    it("explains what is wrong", () => {
        assert.throws(() => parseYamlConfig("mcpServers:\n  - command: uvx\n", "c.yaml"), /mcpServers\[0\]\.name/);
        assert.throws(() => parseYamlConfig("mcpServers: [\n", "c.yaml"), /invalid YAML/);
        assert.throws(() => parseYamlConfig("models: []\n", "c.yaml"), NoServersError);
    });
});
