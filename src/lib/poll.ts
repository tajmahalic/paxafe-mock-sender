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
  /** Minimum wait requested by the server before the next poll. */
  retryAfterMs?: number;
}

export type PollOutcome<T extends StatusSnapshot> =
  | { kind: "settled"; last: T; polls: number }
  | { kind: "final"; last: T; polls: number }
  | { kind: "timeout"; last: T | null; polls: number }
  | { kind: "aborted"; last: T | null; polls: number };

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

export async function pollUntilSettled<T extends StatusSnapshot>(
  fetchStatus: (signal: AbortSignal) => Promise<T>,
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

  let wait = delay;
  while (!signal?.aborted && now() + wait < deadline) {
    await sleep(wait, signal);
    if (signal?.aborted || now() >= deadline) break;

    const timeout = AbortSignal.timeout(Math.max(0, deadline - now()));
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    polls += 1;
    let retryAfterMs = 0;
    let snapshot: T | undefined;
    try {
      snapshot = await fetchStatus(requestSignal);
    } catch {
      // Transient failure: keep polling until the deadline.
    }
    if (requestSignal.aborted || now() >= deadline) break;
    if (snapshot) {
      last = snapshot;
      onUpdate(last);
      if (last.final) return { kind: "final", last, polls };
      if (isSettled(last.status)) return { kind: "settled", last, polls };
      retryAfterMs = last.retryAfterMs ?? 0;
    }
    delay = Math.min(maxDelayMs, Math.round(delay * backoff));
    wait = Math.max(delay, retryAfterMs);
  }
  return { kind: signal?.aborted ? "aborted" : "timeout", last, polls };
}
