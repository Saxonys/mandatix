// Only ever applied to the tail of the output, which can't be inside a string
// because a string always ends with a quote.
const trailingComma = /,(\s*)$/;

// VS Code and Cursor configs allow // comments, /* */ comments and trailing commas.
// This strips them in one pass and leaves string contents untouched, so the result
// can go straight into JSON.parse.
export function stripJsonc(text: string): string {
    let output = "";
    let index = 0;
    while (index < text.length) {
        const char = text[index];
        const next = text[index + 1];
        if (char === '"') {
            const end = findStringEnd(text, index);
            output += text.slice(index, end);
            index = end;
        } else if (char === "/" && next === "/") {
            const end = text.indexOf("\n", index);
            index = end === -1 ? text.length : end;
        } else if (char === "/" && next === "*") {
            const end = text.indexOf("*/", index + 2);
            index = end === -1 ? text.length : end + 2;
        } else if (char === "}" || char === "]") {
            output = output.replace(trailingComma, "$1") + char;
            index++;
        } else {
            output += char;
            index++;
        }
    }
    return output;
}

function findStringEnd(text: string, start: number): number {
    let index = start + 1;
    while (index < text.length && text[index] !== '"') {
        index += text[index] === "\\" ? 2 : 1;
    }
    return index + 1;
}
