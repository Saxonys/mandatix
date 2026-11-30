import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { stripJsonc } from "../src/jsonc.ts";

describe("stripJsonc", () => {
    it("removes comments and trailing commas", () => {
        const text = `{
            // line comment
            "a": [1, 2,], /* block */
            "b": { "c": true, },
        }`;
        assert.deepEqual(JSON.parse(stripJsonc(text)), { a: [1, 2], b: { c: true } });
    });

    it("leaves comment-like and comma-like text inside strings alone", () => {
        const text = `{ "url": "https://x.dev/a//b", "glob": "/* not a comment */", "odd": ",]", }`;
        assert.deepEqual(JSON.parse(stripJsonc(text)), {
            url: "https://x.dev/a//b",
            glob: "/* not a comment */",
            odd: ",]",
        });
    });

    it("handles escaped quotes", () => {
        assert.deepEqual(JSON.parse(stripJsonc(`{ "q": "say \\"hi\\" // still string" }`)), {
            q: 'say "hi" // still string',
        });
    });
});
