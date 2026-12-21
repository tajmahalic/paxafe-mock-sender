/**
 * Concurrent synthetic workload against the Integration API, for throughput and drain
 * measurements. Runs from the command line (`npm run workload`), never in the browser:
 * it needs an API key, which the caller passes in. Nothing here reads the environment.
 *
 * Payloads come from the Generate-mode generator. Each run uses fresh IMEIs and
 * timestamps, so every event is a new reading and should end `processed`.
 */

import { API_KEY_HEADER, INGESTION_PATH, SETTLED_STATUSES, WEBHOOK_PATH, isUuid } from "../contract";
import { defaultConfig, generate, LIMITS, type FaultKind } from "../generate/generate";

export interface WorkloadOptions {
  apiUrl: string;
  apiKey: string;
  events: number;
  /** Webhook requests in flight at once. */
  concurrency: number;
  /** Status reads in flight at once while waiting for events to settle. */
  pollConcurrency?: number;
  /** Give up waiting for events to settle after this long. */
  settleTimeoutMs?: number;
  /** Abort one HTTP request (headers and body) after this long. Status reads are also cut
   *  short at the settle deadline. Default 10 s, the sender app's own upstream limit. */
  requestTimeoutMs?: number;
  /** Payload AccountId; null leaves it out so the key's account applies. */
  accountId?: number | null;
  faults?: Partial<Record<FaultKind, number>>;
  now?: number;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export interface SendResult {
  index: number;
  httpStatus: number | null;
  error: string | null;
  latencyMs: number;
  ingestEventId: string | null;
}

export interface SettleResult {
  ingestEventId: string;
  status: string | null;
  receivedAt: string | null;
  statusChangedAt: string | null;
  attempts: number | null;
}

export interface WorkloadReport {
  events: number;
  concurrency: number;
  send: {
    wallMs: number;
    requestsPerSecond: number;
    accepted: number;
    httpErrors: Record<string, number>;
    networkErrors: number;
    latencyMs: { p50: number; p95: number; p99: number; max: number };
  };
  processing: {
    settled: number;
    unsettled: number;
    byStatus: Record<string, number>;
    /** received_at → status_changed_at per event, from the API's own clock. */
    durationMs: { p50: number; p95: number; p99: number; max: number } | null;
    /** First received_at → last status_changed_at. */
    makespanMs: number | null;
    /** Last received_at → last status_changed_at: how long the queue took to empty after the last send. */
    drainMs: number | null;
    eventsPerSecond: number | null;
    /** First status_changed_at → last: how fast the workers drained, independent of send rate. */
    workerSpanMs: number | null;
    workerEventsPerSecond: number | null;
    /** Status reads that did not return 200, by HTTP status ("timeout" when a read hit its time limit, "network" for other failures).
     *  Counted per read, so one event polled many times can add many. A steady stream of
     *  401/429/5xx here explains events that stay unsettled until the timeout. */
    pollErrors: Record<string, number>;
  };
  /** Share of sent events that did not settle, or settled as `failed`. `rejected`,
   *  `partial`, `duplicate` and `conflict` are answers from the API, not errors: with
   *  fresh generated events (no faults) only `processed` is expected, so check `byStatus`
   *  too. */
  errorRate: number;
}

/** Bodies for `events` fresh readings, split across devices of at most LIMITS.maxCount. */
export function buildBodies(events: number, options: { now: number; accountId?: number | null; faults?: WorkloadOptions["faults"] }): string[] {
  if (!Number.isInteger(events) || events < 1) throw new Error("events must be a whole number of at least 1");
  const bodies: string[] = [];
  const runTag = String(options.now).slice(-9);
  for (let device = 0; bodies.length < events; device++) {
    const count = Math.min(LIMITS.maxCount, events - bodies.length);
    const base = defaultConfig(options.now);
    const imei = `86${runTag}${String(device).padStart(4, "0")}`; // 15 digits, unique per run and device
    const messages = generate({
      ...base,
      seed: (options.now + device) % 2_147_483_647,
      count,
      intervalMinutes: 1,
      startEpochMs: Math.floor(options.now / 60_000) * 60_000 - count * 60_000,
      device: { imei, name: `LOAD${runTag.slice(-4)}${device}` },
      accountId: options.accountId === undefined ? null : options.accountId,
      faults: options.faults ?? {},
    });
    // Faults such as duplicate/conflict add messages; keep exactly the requested count.
    for (const m of messages) if (bodies.length < events) bodies.push(m.body);
  }
  return bodies;
}

/** Run `task` over `items` with at most `limit` running at once, preserving order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await task(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return results;
}

export function percentiles(values: number[]): { p50: number; p95: number; p99: number; max: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
  return { p50: round(at(0.5), 0), p95: round(at(0.95), 0), p99: round(at(0.99), 0), max: round(sorted[sorted.length - 1] ?? 0, 0) };
}

export function summarize(
  events: number,
  concurrency: number,
  sendWallMs: number,
  sends: SendResult[],
  settles: SettleResult[],
  pollErrors: Record<string, number> = {},
): WorkloadReport {
  const httpErrors: Record<string, number> = {};
  let networkErrors = 0;
  for (const s of sends) {
    if (s.httpStatus === null) networkErrors++;
    else if (s.httpStatus !== 202) httpErrors[s.httpStatus] = (httpErrors[s.httpStatus] ?? 0) + 1;
  }
  const accepted = sends.filter((s) => s.ingestEventId).length;

  const byStatus: Record<string, number> = {};
  for (const s of settles) byStatus[s.status ?? "unknown"] = (byStatus[s.status ?? "unknown"] ?? 0) + 1;
  const settled = settles.filter((s) => s.status && SETTLED_STATUSES.has(s.status));
  const times = settled
    .map((s) => ({ received: Date.parse(s.receivedAt ?? ""), changed: Date.parse(s.statusChangedAt ?? "") }))
    .filter((t) => Number.isFinite(t.received) && Number.isFinite(t.changed));
  const durations = times.map((t) => t.changed - t.received);
  const firstReceived = Math.min(...times.map((t) => t.received));
  const lastReceived = Math.max(...times.map((t) => t.received));
  const lastChanged = Math.max(...times.map((t) => t.changed));
  const firstChanged = Math.min(...times.map((t) => t.changed));
  const workerSpanMs = times.length ? lastChanged - firstChanged : null;
  const makespanMs = times.length ? lastChanged - firstReceived : null;

  const failedOrMissing = events - settled.filter((s) => s.status !== "failed").length;
  return {
    events,
    concurrency,
    send: {
      wallMs: Math.round(sendWallMs),
      requestsPerSecond: round(events / (sendWallMs / 1000)),
      accepted,
      httpErrors,
      networkErrors,
      latencyMs: percentiles(sends.map((s) => s.latencyMs)),
    },
    processing: {
      settled: settled.length,
      unsettled: settles.length - settled.length,
      byStatus,
      durationMs: durations.length ? percentiles(durations) : null,
      makespanMs,
      drainMs: times.length ? lastChanged - lastReceived : null,
      eventsPerSecond: makespanMs ? round(times.length / (makespanMs / 1000)) : null,
      workerSpanMs,
      workerEventsPerSecond: workerSpanMs ? round((times.length - 1) / (workerSpanMs / 1000)) : null,
      pollErrors,
    },
    errorRate: round(failedOrMissing / events, 4),
  };
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

export async function runWorkload(options: WorkloadOptions): Promise<WorkloadReport> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  const log = options.log ?? (() => {});
  const base = options.apiUrl.replace(/\/+$/, "");
  const headers = { "content-type": "application/json", [API_KEY_HEADER]: options.apiKey };
  const bodies = buildBodies(options.events, { now: options.now ?? Date.now(), accountId: options.accountId, faults: options.faults });

  log(`sending ${bodies.length} events, ${options.concurrency} at a time`);
  const sendStart = performance.now();
  const sends = await mapLimit(bodies, options.concurrency, async (body, index): Promise<SendResult> => {
    const t0 = performance.now();
    try {
      const res = await fetchImpl(base + WEBHOOK_PATH, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(requestTimeoutMs) });
      const json = (await res.json().catch(() => null)) as { ingest_event_id?: unknown } | null;
      const id = res.status === 202 && typeof json?.ingest_event_id === "string" && isUuid(json.ingest_event_id) ? json.ingest_event_id : null;
      return { index, httpStatus: res.status, error: null, latencyMs: performance.now() - t0, ingestEventId: id };
    } catch (err) {
      return { index, httpStatus: null, error: String(err), latencyMs: performance.now() - t0, ingestEventId: null };
    }
  });
  const sendWallMs = performance.now() - sendStart;
  log(`sent in ${Math.round(sendWallMs)} ms; waiting for events to settle`);

  const pending = new Map<string, SettleResult>();
  for (const s of sends) if (s.ingestEventId) pending.set(s.ingestEventId, { ingestEventId: s.ingestEventId, status: null, receivedAt: null, statusChangedAt: null, attempts: null });
  const deadline = Date.now() + (options.settleTimeoutMs ?? 15 * 60_000);
  const pollErrors: Record<string, number> = {};
  const countPollError = (key: string) => (pollErrors[key] = (pollErrors[key] ?? 0) + 1);
  let open = [...pending.keys()];
  while (open.length && Date.now() < deadline) {
    await mapLimit(open, options.pollConcurrency ?? 20, async (id) => {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) return; // past the deadline: leave it unsettled
      const signal = AbortSignal.timeout(Math.min(requestTimeoutMs, remainingMs));
      try {
        const res = await fetchImpl(`${base}${INGESTION_PATH}/${id}`, { headers: { [API_KEY_HEADER]: options.apiKey }, redirect: "manual", signal });
        if (res.status !== 200) {
          countPollError(String(res.status));
          return;
        }
        const json = (await res.json()) as { status?: string; received_at?: string; status_changed_at?: string; attempts?: number };
        pending.set(id, { ingestEventId: id, status: json.status ?? null, receivedAt: json.received_at ?? null, statusChangedAt: json.status_changed_at ?? null, attempts: json.attempts ?? null });
      } catch (err) {
        // transient: read it again next round
        countPollError(err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError") ? "timeout" : "network");
      }
    });
    open = open.filter((id) => !SETTLED_STATUSES.has(pending.get(id)!.status ?? ""));
    if (open.length) {
      const errs = Object.entries(pollErrors).map(([k, v]) => `${k}×${v}`).join(", ");
      log(`${pending.size - open.length}/${pending.size} settled${errs ? `; poll errors so far: ${errs}` : ""}`);
      await new Promise((r) => setTimeout(r, Math.max(0, Math.min(2000, deadline - Date.now()))));
    }
  }
  return summarize(bodies.length, options.concurrency, sendWallMs, sends, [...pending.values()], pollErrors);
}
