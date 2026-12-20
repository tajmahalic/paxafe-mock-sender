import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const script = "scripts/benchmark-sweep.sh";

describe("benchmark-sweep.sh", () => {
  it("is valid bash", () => {
    expect(spawnSync("bash", ["-n", script]).status).toBe(0);
  });

  it("refuses to run without an output directory", () => {
    const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...process.env, PAXAFE_API_URL: "" } });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("output directory");
  });
});
