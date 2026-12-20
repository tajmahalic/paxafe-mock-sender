import "server-only";

/**
 * Fixed-window rate limiter keyed by client (IP). In memory, so it limits per server
 * instance: enough for a single small demo instance, not a distributed guarantee
 * (documented in the README).
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records a hit; returns how many ms to wait if over the limit, else 0. */
  hit(key: string): number {
    const t = this.now();
    const window = this.windows.get(key);
    if (!window || t - window.start >= this.windowMs) {
      this.windows.set(key, { start: t, count: 1 });
      this.prune(t);
      return 0;
    }
    window.count += 1;
    return window.count > this.limit ? window.start + this.windowMs - t : 0;
  }

  private prune(t: number): void {
    if (this.windows.size < 10_000) return;
    for (const [key, window] of this.windows) {
      if (t - window.start >= this.windowMs) this.windows.delete(key);
    }
  }
}

/**
 * Client address for rate limiting. Behind Render or Vercel the first X-Forwarded-For
 * entry is set by the platform's proxy; run elsewhere, it is client-controlled.
 */
export function clientKey(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first || headers.get("x-real-ip") || "unknown";
}
