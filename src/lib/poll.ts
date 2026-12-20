/**
 * Poll an ingestion until it settles, with backoff and an overall deadline.
 *
 * Transport-agnostic: `fetchStatus` returns the latest status (or throws), so the same
 * loop runs in the browser against the sender's proxy and in tests against fakes.
 */

import { isSettled } from "./contract";

export interface PollOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoff?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

export interface StatusSnapshot {
  /** Ingestion status, or null when this poll got no usable answer (e.g. 404, 5xx). */
  status: string | null;
  /** Stop polling: the API answered in a way that won't change (e.g. 404, 401). */
  final?: boolean;
}

export type PollOutcome<T extends StatusSnapshot> =
  | { kind: "settled"; last: T; polls: number }
  | { kind: "final"; last: T; polls: number }
  | { kind: "timeout"; last: T | null; polls: number }
  | { kind: "aborted"; last: T | null; polls: number };

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

export async function pollUntilSettled<T extends StatusSnapshot>(
  fetchStatus: () => Promise<T>,
  onUpdate: (snapshot: T) => void,
  options: PollOptions = {},
): Promise<PollOutcome<T>> {
  const {
    initialDelayMs = 500,
    maxDelayMs = 5000,
    backoff = 1.6,
    timeoutMs = 60_000,
    signal,
    sleep = defaultSleep,
    now = Date.now,
  } = options;
  const deadline = now() + timeoutMs;
  let delay = initialDelayMs;
  let last: T | null = null;
  let polls = 0;

  while (true) {
    await sleep(delay, signal);
    if (signal?.aborted) return { kind: "aborted", last, polls };
    try {
      last = await fetchStatus();
      polls += 1;
      onUpdate(last);
      if (last.final) return { kind: "final", last, polls };
      if (isSettled(last.status)) return { kind: "settled", last, polls };
    } catch {
      polls += 1; // transient failure: keep polling until the deadline
    }
    if (now() + delay >= deadline) return { kind: "timeout", last, polls };
    delay = Math.min(maxDelayMs, Math.round(delay * backoff));
  }
}
