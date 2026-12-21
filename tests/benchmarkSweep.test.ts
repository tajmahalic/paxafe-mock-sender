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

    const sweepEnv = (url: string, extra: Record<string, string>): NodeJS.ProcessEnv => {
      const env: NodeJS.ProcessEnv = { ...process.env, PAXAFE_API_URL: url, LOAD_TEST_API_KEY: KEY_478, PAUSE_SECONDS: "0", ...extra };
      delete env.ENV_FILE;
      delete env.SQS_QUEUE_URL;
      return env;
    };

    it("stops before the next level when events are not accepted", async () => {
      const dir = path.join(out, "rejected");
      const r = await run("bash", [dir, "1:2 2:3"], sweepEnv(api.url, { LOAD_TEST_API_KEY: "pxk_wrong" }));
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("stopping: unclean run at concurrency 1 (2 not accepted, 0 unsettled, 0 failed, of 2 events)");
      expect(existsSync(path.join(dir, "c2.json"))).toBe(false);
    }, 60_000);

    it("stops before the next level when events do not settle in time", async () => {
      const slow = await startMockApi({ processingDelayMs: 600_000 });
      try {
        const dir = path.join(out, "unsettled");
        const r = await run("bash", [dir, "1:2 2:3"], sweepEnv(slow.url, { SETTLE_TIMEOUT_S: "1" }));
        expect(r.status).not.toBe(0);
        expect(r.stderr).toContain("stopping: unclean run at concurrency 1 (0 not accepted, 2 unsettled, 0 failed, of 2 events)");
        expect(existsSync(path.join(dir, "c2.json"))).toBe(false);
      } finally {
        await slow.close();
      }
    }, 60_000);

    it("stops with a message when the workload itself fails", async () => {
      const dir = path.join(out, "crash");
      const r = await run("bash", [dir, "1:2 2:3"], sweepEnv(api.url, { LOAD_TEST_API_KEY: "" }));
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("stopping: the workload at concurrency 1 failed");
      expect(existsSync(path.join(dir, "c2.log"))).toBe(false);
    }, 60_000);
  });
});
