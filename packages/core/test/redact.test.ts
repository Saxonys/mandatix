import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    fingerprint,
    fingerprintValues,
    looksSecret,
    redactArgs,
    redactUrl,
    withoutFingerprints,
} from "../src/redact.ts";

describe("looksSecret", () => {
    it("catches well-known token formats", () => {
        assert.ok(looksSecret("ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
        assert.ok(looksSecret("sk-proj-Abc123Def456Ghi789Jkl"));
        assert.ok(looksSecret("AKIAIOSFODNN7EXAMPLE"));
        assert.ok(looksSecret("xoxb-1234567890-abcdefghij"));
    });

    it("catches random-looking strings", () => {
        assert.ok(looksSecret("q8Zr3LmX0pVt7Kd2Nw9Ys4Hb"));
    });

    it("leaves ordinary args alone", () => {
        for (const value of [
            "-y",
            "@modelcontextprotocol/server-github",
            "/home/me/projects",
            "mcp-server-sequential-thinking",
            "1.2.3",
        ]) {
            assert.equal(looksSecret(value), false, value);
        }
    });
});

describe("redactArgs", () => {
    it("scrubs --flag=value, --flag value and bare tokens", () => {
        const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
        const result = redactArgs(["--api-key=hunter2", "--token", "hunter2", token, "--verbose"]);
        assert.equal(result[0], `--api-key=REDACTED_${fingerprint("hunter2")}`);
        assert.equal(result[1], "--token");
        assert.equal(result[2], `REDACTED_${fingerprint("hunter2")}`);
        assert.equal(result[3], `REDACTED_${fingerprint(token)}`);
        assert.equal(result[4], "--verbose");
    });

    it("scrubs secrets inside a shell command passed as one arg", () => {
        const [command] = redactArgs(["python serve.py --api-key=hunter2 --token hunter2 --port 8080"]);
        const hidden = `REDACTED_${fingerprint("hunter2")}`;
        assert.equal(command, `python serve.py --api-key=${hidden} --token ${hidden} --port 8080`);
    });

    it("keeps Windows paths intact", () => {
        assert.deepEqual(redactArgs(["C:\\Users\\me\\repo"]), ["C:\\Users\\me\\repo"]);
    });
});

describe("redactUrl", () => {
    it("drops userinfo and scrubs secret query params", () => {
        const result = redactUrl("https://user:pw@api.example.com/mcp?api_key=abc&region=eu");
        assert.equal(result, `https://api.example.com/mcp?api_key=REDACTED_${fingerprint("abc")}&region=eu`);
    });
});

describe("redactUrl with nothing to remove", () => {
    it("returns the URL exactly as written", () => {
        assert.equal(redactUrl("https://mcp.dev.azure.com/{organization}"), "https://mcp.dev.azure.com/{organization}");
        assert.equal(redactUrl("https://api.githubcopilot.com/mcp/"), "https://api.githubcopilot.com/mcp/");
    });
});

describe("fingerprintValues", () => {
    it("never returns the raw value and sorts keys", () => {
        const result = fingerprintValues({ Z: "secret", A: "other" });
        assert.deepEqual(Object.keys(result), ["A", "Z"]);
        assert.ok(!Object.values(result).includes("secret"));
    });
});

describe("withoutFingerprints", () => {
    it("drops every hash but keeps names and structure", () => {
        const server = {
            id: ".mcp.json#api",
            source: ".mcp.json",
            name: "api",
            transport: "stdio" as const,
            command: "node",
            args: redactArgs(["--api-key=hunter2", "--port", "8080"]),
            env: fingerprintValues({ API_TOKEN: "hunter2" }),
            url: redactUrl("https://api.example.com/mcp?token=hunter2"),
            headers: fingerprintValues({ Authorization: "Bearer hunter2" }),
            package: null,
        };
        const plain = withoutFingerprints(server);
        assert.deepEqual(plain.args, ["--api-key=REDACTED", "--port", "8080"]);
        assert.deepEqual(plain.env, { API_TOKEN: "REDACTED" });
        assert.deepEqual(plain.headers, { Authorization: "REDACTED" });
        assert.equal(plain.url, "https://api.example.com/mcp?token=REDACTED");
        assert.ok(!JSON.stringify(plain).includes(fingerprint("hunter2")));
    });
});
