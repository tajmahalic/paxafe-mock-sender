/**
 * Concurrent synthetic workload against the Integration API.
 *
 *   npm run workload -- --events 100 --concurrency 10 [--env-file ../.secrets/load-test-key.env]
 *
 * Options:
 *   --events N          events to send (e.g. 10, 100, 1000)
 *   --concurrency C     webhook requests in flight (default 10)
 *   --poll-concurrency  status reads in flight while waiting (default 20)
 *   --timeout-s         stop waiting for events to settle after this long (default 900)
 *   --request-timeout-s abort any one HTTP request after this long (default 10)
 *   --api-url URL       default: $PAXAFE_API_URL
 *   --key-var NAME      env var holding the API key (default LOAD_TEST_API_KEY)
 *   --env-file PATH     read NAME=value lines from this file first (never commit it)
 *   --label TEXT        free text stored in the report (e.g. "1 worker")
 *   --out PATH          also write the JSON report here
 *
 * The key is read from the environment only, never printed, and never sent anywhere but
 * the API URL. Use a key for a dedicated load-test account so demo data stays clean.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { runWorkload } from "../src/lib/workload/workload.ts";

const { values } = parseArgs({
  options: {
    events: { type: "string" },
    concurrency: { type: "string", default: "10" },
    "poll-concurrency": { type: "string", default: "20" },
    "timeout-s": { type: "string", default: "900" },
    "request-timeout-s": { type: "string", default: "10" },
    "api-url": { type: "string" },
    "key-var": { type: "string", default: "LOAD_TEST_API_KEY" },
    "env-file": { type: "string" },
    label: { type: "string", default: "" },
    out: { type: "string" },
  },
});

if (values["env-file"]) {
  for (const line of readFileSync(values["env-file"], "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!;
  }
}

const int = (name: string, value: string | undefined) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1`);
  return n;
};
const events = int("events", values.events);
const concurrency = int("concurrency", values.concurrency);
const apiUrl = values["api-url"] ?? process.env.PAXAFE_API_URL;
const apiKey = process.env[values["key-var"]!];
if (!apiUrl || !/^https?:\/\//.test(apiUrl)) throw new Error("set --api-url or PAXAFE_API_URL");
if (!apiKey) throw new Error(`set ${values["key-var"]} (or pass --env-file)`);

const startedAt = new Date().toISOString();
const report = await runWorkload({
  apiUrl,
  apiKey,
  events,
  concurrency,
  pollConcurrency: int("poll-concurrency", values["poll-concurrency"]),
  settleTimeoutMs: int("timeout-s", values["timeout-s"]) * 1000,
  requestTimeoutMs: int("request-timeout-s", values["request-timeout-s"]) * 1000,
  log: (line) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${line}`),
});

const full = { label: values.label, apiHost: new URL(apiUrl).host, startedAt, ...report };
console.log(JSON.stringify(full, null, 2));
if (values.out) writeFileSync(values.out, JSON.stringify(full, null, 2) + "\n");
