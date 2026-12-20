import { describe, expect, it } from "vitest";

import { missingConfig, readConfig } from "@/lib/server/config";
import { INVALID_DEMO_KEY, availableProfiles, keyForProfile } from "@/lib/server/profiles";

const full = {
  PAXAFE_API_URL: "https://api.example.test/",
  PAXAFE_KEY_ACCOUNT_478: "pxk_a",
  PAXAFE_KEY_ACCOUNT_999: " ",
  DEMO_PASSCODE: "pass",
  SESSION_SECRET: "x".repeat(32),
};

describe("server config", () => {
  it("reads values, trims the URL's trailing slash and treats blanks as unset", () => {
    const config = readConfig(full);
    expect(config.apiUrl).toBe("https://api.example.test");
    expect(config.keys).toEqual({ account478: "pxk_a", account999: null });
    expect(missingConfig(config)).toEqual([]);
    expect(config.limits).toEqual({ sendsPerMinute: 60, statusPerMinute: 600, loginsPerMinute: 10 });
  });

  it.each(["ftp://x", "not a url", ""])("refuses API URL %j", (url) => {
    expect(readConfig({ ...full, PAXAFE_API_URL: url }).apiUrl).toBeNull();
  });

  it("treats a session secret under 32 characters as missing", () => {
    expect(missingConfig(readConfig({ ...full, SESSION_SECRET: "short" }))).toEqual(["SESSION_SECRET (at least 32 characters)"]);
  });

  it("lists everything missing by name", () => {
    expect(missingConfig(readConfig({}))).toHaveLength(3);
  });

  it("ignores invalid limits", () => {
    expect(readConfig({ ...full, RATE_LIMIT_SENDS_PER_MINUTE: "-1" }).limits.sendsPerMinute).toBe(60);
    expect(readConfig({ ...full, RATE_LIMIT_SENDS_PER_MINUTE: "5" }).limits.sendsPerMinute).toBe(5);
  });
});

describe("profiles", () => {
  const config = readConfig(full);

  it("maps profiles to keys, and the invalid profile to a fixed unknown key", () => {
    expect(keyForProfile("account-478", config)).toBe("pxk_a");
    expect(keyForProfile("account-999", config)).toBeNull();
    expect(keyForProfile("invalid-key", config)).toBe(INVALID_DEMO_KEY);
  });

  it("reports availability as booleans only", () => {
    expect(availableProfiles(config)).toEqual({ "account-478": true, "account-999": false, "invalid-key": true });
  });
});
