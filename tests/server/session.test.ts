import { describe, expect, it } from "vitest";

import { SESSION_TTL_MS, createSessionToken, safeEqual, verifySessionToken } from "@/lib/server/session";

const SECRET = "s".repeat(40);
const T0 = 1_800_000_000_000;

describe("session token", () => {
  const token = createSessionToken(SECRET, T0);

  it("verifies until it expires", () => {
    expect(verifySessionToken(token, SECRET, T0 + 1)).toBe(true);
    expect(verifySessionToken(token, SECRET, T0 + SESSION_TTL_MS)).toBe(false);
  });

  it("is refused under another secret", () => {
    expect(verifySessionToken(token, "t".repeat(40), T0)).toBe(false);
  });

  it("is refused when its expiry is extended", () => {
    const [expiry, mac] = token.split(".");
    expect(verifySessionToken(`${Number(expiry) + 1_000_000}.${mac}`, SECRET, T0)).toBe(false);
  });

  it.each([undefined, "", ".", "abc", "123", "123.", "x.y", `${T0 + 1000}.`, "1e20.abc"])("refuses %j", (bad) => {
    expect(verifySessionToken(bad, SECRET, T0)).toBe(false);
  });

  it("compares strings of different lengths safely", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "x")).toBe(false);
  });
});
