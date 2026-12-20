#!/usr/bin/env node
/**
 * Proves that no secret reaches the browser (ADR-022).
 *
 * 1. Builds with sentinel values for every secret env var.
 * 2. Scans everything the browser can download (.next/static) for the sentinels.
 * 3. Starts the built app, signs in, and scans the rendered page HTML too.
 *
 * Usage: npm run check:bundle   (takes about a minute; needs a free port 3917)
 */
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const SENTINELS = {
  PAXAFE_KEY_ACCOUNT_478: "pxk_SENTINEL_478_must_not_reach_browser",
  PAXAFE_KEY_ACCOUNT_999: "pxk_SENTINEL_999_must_not_reach_browser",
  DEMO_PASSCODE: "SENTINEL_passcode_must_not_reach_browser",
  SESSION_SECRET: "SENTINEL_session_secret_must_not_reach_browser_000",
};
const env = { ...process.env, ...SENTINELS, PAXAFE_API_URL: "http://127.0.0.1:9", NEXT_TELEMETRY_DISABLED: "1" };
const PORT = 3917;

class CheckFailed extends Error {}

function fail(message) {
  throw new CheckFailed(message);
}

function findSentinels(text, where) {
  for (const [name, value] of Object.entries(SENTINELS)) {
    if (text.includes(value)) fail(`${name} found in ${where}`);
  }
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const base = `http://127.0.0.1:${PORT}`;
if (await fetch(`${base}/api/health`).then(() => true, () => false)) {
  console.error(`check:bundle FAILED: something is already listening on port ${PORT}; stop it first`);
  process.exit(1);
}

console.log("building with sentinel secrets…");
const build = spawnSync("npx", ["next", "build"], { cwd: root, env, stdio: "inherit" });
if (build.status !== 0) {
  console.error("check:bundle FAILED: next build failed");
  process.exit(1);
}

const staticFiles = walk(path.join(root, ".next", "static"));
try {
  for (const file of staticFiles) findSentinels(readFileSync(file, "latin1"), path.relative(root, file));
} catch (error) {
  console.error(`check:bundle FAILED: ${error.message}`);
  process.exit(1);
}
console.log(`scanned ${staticFiles.length} static files: no secrets`);

const server = spawn("npx", ["next", "start", "-p", String(PORT)], { cwd: root, env, stdio: "ignore", detached: true });
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    ready = await fetch(`${base}/api/health`).then((r) => r.ok, () => false);
  }
  if (!ready) fail("server did not start");

  const login = await fetch(`${base}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode: SENTINELS.DEMO_PASSCODE }),
  });
  if (login.status !== 200) fail(`sign-in returned ${login.status}`);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const html = await (await fetch(`${base}/`, { headers: { cookie } })).text();
  if (!html.includes("Standard Temperature Shipment")) fail("signed-in page did not render the samples");
  findSentinels(html, "the signed-in page HTML");
  findSentinels(await (await fetch(`${base}/`)).text(), "the sign-in page HTML");
  console.log("scanned rendered pages: no secrets");
  console.log("check:bundle passed");
} catch (error) {
  console.error(`check:bundle FAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  process.kill(-server.pid); // the whole process group: npx and next-server
}
