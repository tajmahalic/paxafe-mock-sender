import { describe, expect, it } from "vitest";

import { RateLimiter, clientKey } from "@/lib/server/rateLimit";

describe("RateLimiter", () => {
  it("allows the limit per window, then reports the wait, then resets", () => {
    let t = 0;
    const limiter = new RateLimiter(3, 60_000, () => t);
    expect([limiter.hit("a"), limiter.hit("a"), limiter.hit("a")]).toEqual([0, 0, 0]);
    t = 10_000;
    expect(limiter.hit("a")).toBe(50_000);
    expect(limiter.hit("b")).toBe(0); // per client
    t = 60_000;
    expect(limiter.hit("a")).toBe(0);
  });
});

describe("clientKey", () => {
  it("uses the first X-Forwarded-For entry, then X-Real-IP", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" }))).toBe("203.0.113.5");
    expect(clientKey(new Headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientKey(new Headers())).toBe("unknown");
  });
});
