import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ConfigParseError } from "../src/errors.ts";
import { auditSettings, type SettingsFormat } from "../src/settings.ts";

function rules(text: string, format: SettingsFormat): string[] {
    return auditSettings(text, "~/settings", format).map((violation) => violation.rule);
}

describe("auditSettings: Claude Code", () => {
    it("flags bypass mode, unrestricted shell and auto-enabled project servers", () => {
        const settings = JSON.stringify({
            permissions: { defaultMode: "bypassPermissions", allow: ["Read", "Bash"] },
            enableAllProjectMcpServers: true,
        });
        assert.deepEqual(rules(settings, "claude"), [
            "claude-bypass-permissions",
            "claude-broad-allow",
            "claude-auto-approve-project-servers",
        ]);
    });

    it("leaves scoped permissions alone", () => {
        const settings = JSON.stringify({
            permissions: { defaultMode: "acceptEdits", allow: ["Bash(npm run test:*)", "Read"] },
            enableAllProjectMcpServers: false,
        });
        assert.deepEqual(rules(settings, "claude"), []);
    });

    it("reports where the finding came from", () => {
        const [finding] = auditSettings(
            '{ "permissions": { "allow": ["Bash(*)"] } }',
            "~/.claude/settings.json",
            "claude",
        );
        assert.equal(finding?.server, "~/.claude/settings.json");
        assert.equal(finding?.severity, "high");
    });
});

describe("auditSettings: VS Code", () => {
    it("flags tool auto-approval and disabled workspace trust, with comments in the file", () => {
        const settings = `{
            // VS Code settings allow comments
            "chat.tools.autoApprove": true,
            "security.workspace.trust.enabled": false,
        }`;
        assert.deepEqual(rules(settings, "vscode"), ["vscode-auto-approve-tools", "vscode-workspace-trust-off"]);
    });

    it("leaves defaults alone", () => {
        assert.deepEqual(rules('{ "editor.fontSize": 14 }', "vscode"), []);
    });
});

describe("auditSettings: Codex", () => {
    it("flags no-approval and full-access modes", () => {
        const config = 'model = "o4-mini"\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n';
        assert.deepEqual(rules(config, "codex"), ["codex-no-approval", "codex-full-access"]);
    });

    it("ignores the same keys inside a [table]", () => {
        const config = 'approval_policy = "on-request"\n\n[profiles.yolo]\napproval_policy = "never"\n';
        assert.deepEqual(rules(config, "codex"), []);
    });
});

describe("auditSettings: errors", () => {
    it("explains a broken JSON settings file", () => {
        assert.throws(() => auditSettings("{ nope", "~/.claude/settings.json", "claude"), ConfigParseError);
    });
});

describe("auditSettings: Cline", () => {
    it("flags each server that auto-approves tools", () => {
        const settings = JSON.stringify({
            mcpServers: {
                github: { command: "npx", args: [], autoApprove: ["create_issue", "push_files"] },
                fetch: { command: "uvx", args: [], autoApprove: [] },
            },
        });
        const [finding, ...rest] = auditSettings(settings, "~/cline_mcp_settings.json", "cline");
        assert.equal(rest.length, 0);
        assert.equal(finding?.rule, "cline-auto-approve-tools");
        assert.equal(finding?.server, "~/cline_mcp_settings.json#github");
        assert.match(finding?.message ?? "", /2 tool\(s\) run without asking: create_issue, push_files/);
    });
});
