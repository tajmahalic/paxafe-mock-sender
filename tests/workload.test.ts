import Ajv from "ajv";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildBodies, mapLimit, percentiles, runWorkload, summarize } from "@/lib/workload/workload";

import { KEY_478, startMockApi } from "./helpers/mockApi";
import { ROOT } from "./helpers/paths";

const NOW = Date.UTC(2026, 11, 20, 18, 0, 0);

describe("buildBodies", () => {
  it("makes exactly the requested number of distinct, schema-valid readings, beyond one device's limit", () => {
    const bodies = buildBodies(1200, { now: NOW });
    expect(bodies).toHaveLength(1200);
    const keys = new Set(bodies.map((b) => { const p = JSON.parse(b); return `${p.DeviceId}|${p.EntryTimeEpoch}`; }));
    expect(keys.size).toBe(1200);
    const schema = JSON.parse(readFileSync(path.join(ROOT, "fixtures/supplied/tive-incoming-schema.json"), "utf8"));
    const ajv = new Ajv({ strict: false, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    for (const b of [bodies[0]!, bodies[600]!, bodies[1199]!]) expect(validate(JSON.parse(b)), JSON.stringify(validate.errors)).toBe(true);
  });

  it("leaves AccountId out by default, so the key decides the account", () => {
    expect(JSON.parse(buildBodies(1, { now: NOW })[0]!)).not.toHaveProperty("AccountId");
  });

  it("differs between runs started at different times", () => {
    expect(buildBodies(1, { now: NOW })[0]).not.toBe(buildBodies(1, { now: NOW + 1 })[0]);
  });
});

describe("mapLimit", () => {
  it("never exceeds the limit and keeps order", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return n * 2;
    });
    expect(peak).toBe(3);
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });
});

describe("summarize", () => {
  it("computes processing duration, drain and error rate from the API's timestamps", () => {
    const t = (s: number) => new Date(NOW + s * 1000).toISOString();
    const report = summarize(
      4,
      2,
      2000,
      [
        { index: 0, httpStatus: 202, error: null, latencyMs: 100, ingestEventId: "a" },
        { index: 1, httpStatus: 202, error: null, latencyMs: 200, ingestEventId: "b" },
        { index: 2, httpStatus: 202, error: null, latencyMs: 300, ingestEventId: "c" },
        { index: 3, httpStatus: 503, error: null, latencyMs: 400, ingestEventId: null },
      ],
      [
        { ingestEventId: "a", status: "processed", receivedAt: t(0), statusChangedAt: t(1), attempts: 1 },
        { ingestEventId: "b", status: "processed", receivedAt: t(1), statusChangedAt: t(3), attempts: 1 },
        { ingestEventId: "c", status: "failed", receivedAt: t(2), statusChangedAt: t(10), attempts: 5 },
      ],
    );
    expect(report.send.httpErrors).toEqual({ 503: 1 });
    expect(report.send.accepted).toBe(3);
    expect(report.processing.byStatus).toEqual({ processed: 2, failed: 1 });
    expect(report.processing.makespanMs).toBe(10_000);
    expect(report.processing.drainMs).toBe(8_000);
    expect(report.processing.workerSpanMs).toBe(9_000); // first change t1 → last t10
    expect(report.processing.workerEventsPerSecond).toBe(0.22); // 2 intervals in 9 s
    expect(report.processing.durationMs?.max).toBe(8_000);
    expect(report.errorRate).toBe(0.5); // one 503, one failed
    expect(report.processing.pollErrors).toEqual({});
  });

  it("percentiles of an empty list are zero", () => {
    expect(percentiles([])).toEqual({ p50: 0, p95: 0, p99: 0, max: 0 });
  });
});

describe("runWorkload status polling", () => {
  it("counts status reads that fail, so a stuck poll is visible in the report", async () => {
    const id = "6f1c1a5e-2d3b-4c5d-8e9f-0a1b2c3d4e5f";
    let polls = 0;
    const fetchImpl = (async (url: string) => {
      if (url.endsWith("/api/webhook/tive")) return new Response(JSON.stringify({ ingest_event_id: id, status: "queued" }), { status: 202 });
      polls++;
      if (polls === 1) return new Response("{}", { status: 429 });
      if (polls === 2) throw new TypeError("fetch failed");
      return new Response(JSON.stringify({ status: "processed", received_at: "2026-12-20T18:00:00Z", status_changed_at: "2026-12-20T18:00:01Z", attempts: 1 }), { status: 200 });
    }) as typeof fetch;
    const report = await runWorkload({ apiUrl: "http://api.test", apiKey: "pxk_x", events: 1, concurrency: 1, now: NOW, fetchImpl });
    expect(report.processing.pollErrors).toEqual({ 429: 1, network: 1 });
    expect(report.processing.byStatus).toEqual({ processed: 1 });
    expect(report.errorRate).toBe(0);
  }, 15_000);
  // A server that accepts the connection and never answers, until the request is aborted.
  const hang = (init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));

  it("aborts a webhook request that hangs and records it as a failed send", async () => {
    const fetchImpl = ((_url: string, init?: RequestInit) => hang(init)) as typeof fetch;
    const t0 = Date.now();
    const report = await runWorkload({ apiUrl: "http://api.test", apiKey: "pxk_x", events: 2, concurrency: 2, now: NOW, fetchImpl, requestTimeoutMs: 100 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(report.send.accepted).toBe(0);
    expect(report.errorRate).toBe(1);
  });

  it("cuts a hanging status read short at the settle deadline, not the request timeout", async () => {
    const id = "6f1c1a5e-2d3b-4c5d-8e9f-0a1b2c3d4e5f";
    const fetchImpl = (async (url: string, init?: RequestInit) =>
      url.endsWith("/api/webhook/tive")
        ? new Response(JSON.stringify({ ingest_event_id: id, status: "queued" }), { status: 202 })
        : hang(init)) as typeof fetch;
    const t0 = Date.now();
    const report = await runWorkload({ apiUrl: "http://api.test", apiKey: "pxk_x", events: 1, concurrency: 1, now: NOW, fetchImpl, requestTimeoutMs: 60_000, settleTimeoutMs: 300 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(report.processing.unsettled).toBe(1);
    expect(report.processing.pollErrors).toEqual({ timeout: 1 });
    expect(report.errorRate).toBe(1);
  });
});

describe("runWorkload against the mock API", () => {
  let api: Awaited<ReturnType<typeof startMockApi>>;
  beforeAll(async () => { api = await startMockApi({ processingDelayMs: 0 }); });
  afterAll(async () => { await api.close(); });

  it("sends every event, waits for each to settle and reports no errors", async () => {
    const report = await runWorkload({ apiUrl: api.url, apiKey: KEY_478, events: 25, concurrency: 5, now: NOW });
    expect(report.send.accepted).toBe(25);
    expect(report.processing.settled).toBe(25);
    expect(report.processing.byStatus).toEqual({ processed: 25 });
    expect(report.errorRate).toBe(0);
  });

  it("counts a rejected key as an error for every event", async () => {
    const report = await runWorkload({ apiUrl: api.url, apiKey: "pxk_wrong", events: 3, concurrency: 3, now: NOW });
    expect(report.send.httpErrors).toEqual({ 401: 3 });
    expect(report.errorRate).toBe(1);
  });
});
