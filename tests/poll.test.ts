import { afterEach, describe, expect, it, vi } from "vitest";

import { pollUntilSettled, type StatusSnapshot } from "@/lib/poll";
import { fetchStatus as readStatus } from "@/lib/statusPoll";

/** A fake clock: sleep advances time instantly and records each delay. */
function fakeTime() {
  let t = 0;
  const delays: number[] = [];
  return {
    delays,
    now: () => t,
    sleep: async (ms: number) => {
      delays.push(ms);
      t += ms;
    },
  };
}

const sequence = (...items: Array<StatusSnapshot | Error>) => {
  let i = 0;
  return async () => {
    const item = items[Math.min(i++, items.length - 1)]!;
    if (item instanceof Error) throw item;
    return item;
  };
};

describe("pollUntilSettled", () => {
  it("polls until a settled status and reports every update", async () => {
    const clock = fakeTime();
    const seen: Array<string | null> = [];
    const result = await pollUntilSettled(
      sequence({ status: "queued" }, { status: "processing" }, { status: "partial" }),
      (s) => seen.push(s.status),
      clock,
    );
    expect(result.kind).toBe("settled");
    expect(result.polls).toBe(3);
    expect(seen).toEqual(["queued", "processing", "partial"]);
  });

  it("backs off up to the maximum delay", async () => {
    const clock = fakeTime();
    await pollUntilSettled(sequence({ status: "queued" }), () => {}, { ...clock, initialDelayMs: 500, backoff: 2, maxDelayMs: 3000, timeoutMs: 20_000 });
    expect(clock.delays.slice(0, 5)).toEqual([500, 1000, 2000, 3000, 3000]);
  });

  it("stops at once on a final answer such as 404", async () => {
    const result = await pollUntilSettled(sequence({ status: null, final: true }), () => {}, fakeTime());
    expect(result).toMatchObject({ kind: "final", polls: 1 });
  });

  it("keeps polling through transient errors", async () => {
    const result = await pollUntilSettled(sequence(new Error("503"), new Error("network"), { status: "processed" }), () => {}, fakeTime());
    expect(result).toMatchObject({ kind: "settled", polls: 3 });
  });

  it("gives up at the deadline and keeps the last status", async () => {
    const clock = fakeTime();
    const result = await pollUntilSettled(sequence({ status: "queued" }), () => {}, { ...clock, timeoutMs: 10_000 });
    expect(result.kind).toBe("timeout");
    expect(result.last?.status).toBe("queued");
    expect(clock.now()).toBeLessThanOrEqual(10_000);
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    const result = await pollUntilSettled(
      sequence({ status: "queued" }),
      () => controller.abort(),
      { ...fakeTime(), signal: controller.signal },
    );
    expect(result.kind).toBe("aborted");
  });
});

describe("sender status polling", () => {
  const fetchStatus = (signal: AbortSignal) => readStatus("event-id", "account-478", signal);
  const proxyStatus = (httpStatus: number, status?: string) =>
    Response.json({ httpStatus, ingestion: status ? { status } : null });
  const limited = (retryAfter: string) =>
    Response.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": retryAfter } });

  afterEach(() => vi.unstubAllGlobals());

  it("stops on a sender 401 and reports the expired session", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const update = vi.fn();
    const result = await pollUntilSettled(fetchStatus, update, fakeTime());
    expect(result).toMatchObject({ kind: "final", polls: 1 });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      senderError: "Session expired: reload and enter the passcode.",
    }));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows rate limiting and waits for Retry-After even above the backoff cap", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(limited("8"))
      .mockResolvedValueOnce(proxyStatus(200, "processed")));
    const clock = fakeTime();
    const update = vi.fn();
    const result = await pollUntilSettled(fetchStatus, update, clock);
    expect(result).toMatchObject({ kind: "settled", polls: 2 });
    expect(clock.delays).toEqual([500, 8000]);
    expect(update).toHaveBeenNthCalledWith(1, expect.objectContaining({
      senderError: "Polling rate-limited by the sender.",
    }));
    expect(update.mock.calls[1]?.[0].senderError).toBeUndefined();
  });

  it("keeps the rate-limit notice when Retry-After reaches the deadline", async () => {
    const fetch = vi.fn().mockResolvedValue(limited("2"));
    vi.stubGlobal("fetch", fetch);
    const clock = fakeTime();
    const result = await pollUntilSettled(fetchStatus, vi.fn(), { ...clock, timeoutMs: 2500 });
    expect(result).toMatchObject({
      kind: "timeout",
      last: { senderError: "Polling rate-limited by the sender." },
      polls: 1,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("backs off through browser network errors and proxied upstream 5xx responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(proxyStatus(503)).mockResolvedValueOnce(proxyStatus(200, "processed")));
    const clock = fakeTime();
    const result = await pollUntilSettled(fetchStatus, vi.fn(), clock);
    expect(result).toMatchObject({ kind: "settled", polls: 3 });
    expect(clock.delays).toEqual([500, 800, 1280]);
  });
});
