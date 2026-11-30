import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config({ ignores: ["**/dist/", "graft/"] }, js.configs.recommended, tseslint.configs.strict, {
    rules: {
        "no-console": "error",
        eqeqeq: "error",
    },
});
