import path from "node:path";

import type { PackageRef } from "./types.ts";

const exactSemver = /^\d+\.\d+\.\d+([-+][\w.-]+)?$/;
const imageDigest = /^sha256:[a-f0-9]{64}$/;

// docker/podman flags that consume the next argument, so it isn't mistaken for the image.
const dockerValueFlags = new Set([
    "-e",
    "--env",
    "--env-file",
    "-v",
    "--volume",
    "--name",
    "-p",
    "--publish",
    "--network",
    "--entrypoint",
    "-w",
    "--workdir",
    "-u",
    "--user",
    "--mount",
]);

export function inferPackage(command: string | null, args: string[]): PackageRef | null {
    if (!command) {
        return null;
    }
    const positional = args.filter((arg) => !arg.startsWith("-"));
    switch (path.basename(command).replace(/\.(cmd|exe)$/i, "")) {
        case "npx":
        case "bunx":
            return positional[0] ? parseNpmSpec(positional[0]) : null;
        case "pnpm":
        case "yarn":
            return positional[0] === "dlx" && positional[1] ? parseNpmSpec(positional[1]) : null;
        case "uvx":
        case "pipx": {
            const spec = positional.find((arg) => arg !== "run");
            return spec ? parsePypiSpec(spec) : null;
        }
        case "docker":
        case "podman":
            return findImage(args);
        default:
            return null;
    }
}

export function parseNpmSpec(spec: string): PackageRef {
    const at = spec.lastIndexOf("@");
    if (at <= 0) {
        return { registry: "npm", name: spec, version: null };
    }
    const version = spec.slice(at + 1);
    return { registry: "npm", name: spec.slice(0, at), version: exactSemver.test(version) ? version : null };
}

export function parsePypiSpec(spec: string): PackageRef {
    const [name = spec, version = ""] = spec.split(/==|@/);
    return { registry: "pypi", name, version: exactSemver.test(version) ? version : null };
}

export function parseImageRef(ref: string): PackageRef {
    const [nameAndTag = ref, digest] = ref.split("@");
    if (digest && imageDigest.test(digest)) {
        return { registry: "oci", name: nameAndTag.replace(/:[^/:]+$/, ""), version: digest };
    }
    const tagStart = nameAndTag.lastIndexOf(":");
    const hasTag = tagStart > nameAndTag.lastIndexOf("/");
    if (!hasTag) {
        return { registry: "oci", name: nameAndTag, version: null };
    }
    const tag = nameAndTag.slice(tagStart + 1);
    return { registry: "oci", name: nameAndTag.slice(0, tagStart), version: tag === "latest" ? null : tag };
}

function findImage(args: string[]): PackageRef | null {
    const start = args.indexOf("run");
    if (start === -1) {
        return null;
    }
    for (let index = start + 1; index < args.length; index++) {
        const arg = args[index] ?? "";
        if (dockerValueFlags.has(arg)) {
            index++;
            continue;
        }
        if (!arg.startsWith("-")) {
            return parseImageRef(arg);
        }
    }
    return null;
}

export function formatPackage(ref: PackageRef): string {
    return `${ref.registry}:${ref.name}@${ref.version ?? "unpinned"}`;
}
