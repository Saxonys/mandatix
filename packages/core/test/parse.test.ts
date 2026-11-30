import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ConfigParseError } from "../src/errors.ts";
import { inferPackage } from "../src/packages.ts";
import { parseConfig } from "../src/parse.ts";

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
