import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ROOT } from "./helpers/paths";

/** Structural rules enforced by test rather than by memory (AGENTS.md). */

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx|mjs)$/.test(name) ? [full] : [];
  });
}

const source = [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "mock-api"))];
const read = (file: string) => readFileSync(file, "utf8");
const rel = (file: string) => path.relative(ROOT, file);

describe("code boundaries", () => {
  it("every server module is marked server-only, so a client import fails the build", () => {
    const server = source.filter((f) => f.includes(`${path.sep}lib${path.sep}server${path.sep}`));
    expect(server.length).toBeGreaterThan(5);
    for (const file of server) expect(read(file), rel(file)).toMatch(/^import "server-only";/m);
  });

  it("client components never import server modules", () => {
    const client = source.filter((f) => /^["']use client["'];/.test(read(f)));
    expect(client.length).toBeGreaterThan(3);
    for (const file of client) expect(read(file), rel(file)).not.toMatch(/lib\/server|server-only|process\.env/);
  });

  it("nothing reads environment variables outside the server config and the mock API", () => {
    const allowed = new Set(["src/lib/server/config.ts", "mock-api/main.ts"]);
    for (const file of source.filter((f) => !allowed.has(rel(f)))) expect(read(file), rel(file)).not.toMatch(/process\.env/);
  });

  it("nothing reaches into the integration repo or the workspace", () => {
    for (const file of source) expect(read(file), rel(file)).not.toMatch(/paxafe-tive-integration|px-sr-sw-eng|\.\.\/\.\.\/\.\./);
  });
});
