import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { KEY_478, startMockApi } from "./helpers/mockApi";

const script = "scripts/benchmark-sweep.sh";
// macOS ships bash 3.2 as /bin/bash; it is stricter about empty arrays under `set -u`.
const shells = ["/bin/bash", "bash"].filter((sh, i, all) => all.indexOf(sh) === i && (sh !== "/bin/bash" || existsSync(sh)));

function run(shell: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ status: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(shell, [script, ...args], { env });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stderr }));
  });
}

describe("benchmark-sweep.sh", () => {
  it("is valid bash", () => {
    expect(spawnSync("bash", ["-n", script]).status).toBe(0);
  });

  it("refuses to run without an output directory", () => {
    const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...process.env, PAXAFE_API_URL: "" } });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("output directory");
  });

  describe("runs a level against the mock API", () => {
    let api: Awaited<ReturnType<typeof startMockApi>>;
    let out: string;
    beforeAll(async () => {
      api = await startMockApi({ processingDelayMs: 0 });
      out = mkdtempSync(path.join(tmpdir(), "sweep-"));
    });
    afterAll(async () => {
      await api.close();
      rmSync(out, { recursive: true, force: true });
    });

    it.each(shells)("with %s and no ENV_FILE (key from the environment)", async (shell) => {
      const dir = path.join(out, shell.replace(/\W+/g, "_"));
      const env: NodeJS.ProcessEnv = { ...process.env, PAXAFE_API_URL: api.url, LOAD_TEST_API_KEY: KEY_478, PAUSE_SECONDS: "0" };
      delete env.ENV_FILE;
      delete env.SQS_QUEUE_URL;
      const r = await run(shell, [dir, "2:3"], env);
      expect(r.stderr).not.toContain("unbound variable");
      expect(r.status).toBe(0);
      const report = JSON.parse(readFileSync(path.join(dir, "c2.json"), "utf8"));
      expect(report.send.accepted).toBe(3);
      expect(report.processing.byStatus).toEqual({ processed: 3 });
      expect(readFileSync(path.join(dir, "c2.log"), "utf8")).not.toContain(KEY_478);
    }, 60_000);
  });
});
