import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as health } from "@/app/api/health/route";
import { GET as status } from "@/app/api/ingestions/[id]/route";
import { POST as send } from "@/app/api/send/route";
import { DELETE as logout, POST as login } from "@/app/api/session/route";
import type { SendResult, StatusResult } from "@/lib/proxyTypes";
import { resetRateLimits } from "@/lib/server/guard";
import { INVALID_DEMO_KEY } from "@/lib/server/profiles";

import { KEY_478, KEY_999, startMockApi } from "./helpers/mockApi";

/** The sender's own HTTP routes, called as Next would call them, against the mock API. */

const BASE = "http://sender.test";
const PASSCODE = "correct horse battery staple";
let api: Awaited<ReturnType<typeof startMockApi>>;

beforeAll(async () => (api = await startMockApi()));
afterAll(() => api.close());

function configure(overrides: Record<string, string> = {}) {
  const env = {
    PAXAFE_API_URL: api.url,
    PAXAFE_KEY_ACCOUNT_478: KEY_478,
    PAXAFE_KEY_ACCOUNT_999: KEY_999,
    DEMO_PASSCODE: PASSCODE,
    SESSION_SECRET: "test-secret-".padEnd(48, "x"),
    ...overrides,
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
}

beforeEach(() => {
  resetRateLimits();
  configure();
});
afterEach(() => vi.unstubAllEnvs());

const jsonRequest = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function signIn(ip = "203.0.113.1"): Promise<string> {
  const response = await login(jsonRequest("/api/session", { passcode: PASSCODE }, { "x-forwarded-for": ip }));
  expect(response.status).toBe(200);
  const setCookie = response.headers.get("set-cookie")!;
  expect(setCookie).toMatch(/HttpOnly/);
  expect(setCookie).toMatch(/SameSite=Strict/);
  return setCookie.split(";")[0]!;
}

const sendAs = (cookie: string, profile: string, body: string, ip = "203.0.113.1") =>
  send(jsonRequest("/api/send", { profile, body }, { cookie, "x-forwarded-for": ip }));

const statusAs = (cookie: string, id: string, profile: string) =>
  status(new Request(`${BASE}/api/ingestions/${id}?profile=${profile}`, { headers: { cookie } }), {
    params: Promise.resolve({ id }),
  });

const VALID_478 = JSON.stringify({ DeviceId: "866088073468499", DeviceName: "G1", AccountId: 478 });

describe("health", () => {
  it("reports whether the sender is configured, without values", async () => {
    expect(await (await health()).json()).toEqual({ ok: true, configured: true });
    vi.stubEnv("DEMO_PASSCODE", "");
    expect(await (await health()).json()).toEqual({ ok: true, configured: false });
  });
});

describe("session", () => {
  it("refuses a wrong passcode", async () => {
    const response = await login(jsonRequest("/api/session", { passcode: "nope" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("rate-limits login attempts per client", async () => {
    vi.stubEnv("RATE_LIMIT_LOGINS_PER_MINUTE", "2");
    const attempt = () => login(jsonRequest("/api/session", { passcode: "nope" }, { "x-forwarded-for": "198.51.100.9" }));
    expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(401);
    const third = await attempt();
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("sets a Secure cookie behind HTTPS and clears it on sign-out", async () => {
    const response = await login(jsonRequest("/api/session", { passcode: PASSCODE }, { "x-forwarded-proto": "https" }));
    expect(response.headers.get("set-cookie")).toMatch(/; Secure/);
    expect((await logout(new Request(`${BASE}/api/session`, { method: "DELETE" }))).headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  it("answers 503 with the missing variable names when unconfigured", async () => {
    vi.stubEnv("SESSION_SECRET", "short");
    const response = await login(jsonRequest("/api/session", { passcode: PASSCODE }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "not_configured" });
  });
});

describe("send and status", () => {
  it("require a session", async () => {
    expect((await sendAs("", "account-478", VALID_478)).status).toBe(401);
    expect((await sendAs("sender_session=123.forged", "account-478", VALID_478)).status).toBe(401);
    expect((await statusAs("", "3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a1b", "account-478")).status).toBe(401);
  });

  it("send forwards the body and returns the API's answer, then status follows it to settled", async () => {
    const cookie = await signIn();
    const response = await sendAs(cookie, "account-478", VALID_478);
    expect(response.status).toBe(200);
    const sent = (await response.json()) as SendResult;
    expect(sent).toMatchObject({ httpStatus: 202, acceptedStatus: "queued" });

    const polled = (await (await statusAs(cookie, sent.ingestEventId!, "account-478")).json()) as StatusResult;
    expect(polled.httpStatus).toBe(200);
    expect(polled.ingestion?.status).toBe("processed");
  });

  it("account 999's key can't read account 478's event (404 passed through)", async () => {
    const cookie = await signIn();
    const sent = (await (await sendAs(cookie, "account-478", VALID_478)).json()) as SendResult;
    const other = (await (await statusAs(cookie, sent.ingestEventId!, "account-999")).json()) as StatusResult;
    expect(other.httpStatus).toBe(404);
  });

  it("the invalid-key profile gets the API's 401", async () => {
    const cookie = await signIn();
    const sent = (await (await sendAs(cookie, "invalid-key", VALID_478)).json()) as SendResult;
    expect(sent).toMatchObject({ httpStatus: 401, ingestEventId: null });
  });

  it("forwards bodies the API should refuse, so their 400/413 is visible", async () => {
    const cookie = await signIn();
    expect(((await (await sendAs(cookie, "account-478", "{truncated")).json()) as SendResult).httpStatus).toBe(400);
    const big = JSON.stringify({ Padding: "x".repeat(70_000) });
    expect(((await (await sendAs(cookie, "account-478", big)).json()) as SendResult).httpStatus).toBe(413);
  });

  it("rejects bad requests to the sender itself", async () => {
    const cookie = await signIn();
    expect((await sendAs(cookie, "account-123", VALID_478)).status).toBe(400);
    expect((await send(jsonRequest("/api/send", "[]", { cookie }))).status).toBe(400);
    expect((await send(new Request(`${BASE}/api/send`, { method: "POST", headers: { cookie }, body: "{}" }))).status).toBe(400);
    expect((await sendAs(cookie, "account-478", "x".repeat(300 * 1024))).status).toBe(400);
    expect((await statusAs(cookie, "not-a-uuid", "account-478")).status).toBe(400);
    expect((await statusAs(cookie, "3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a1b", "nobody")).status).toBe(400);
  });

  it("answers 503 for a profile whose key isn't configured", async () => {
    const cookie = await signIn();
    vi.stubEnv("PAXAFE_KEY_ACCOUNT_999", "");
    const response = await sendAs(cookie, "account-999", VALID_478);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "profile_not_configured", profile: "account-999" });
  });

  it("rate-limits sends per client", async () => {
    vi.stubEnv("RATE_LIMIT_SENDS_PER_MINUTE", "1");
    const cookie = await signIn();
    expect((await sendAs(cookie, "account-478", VALID_478, "192.0.2.50")).status).toBe(200);
    expect((await sendAs(cookie, "account-478", VALID_478, "192.0.2.50")).status).toBe(429);
  });

  it("never returns an API key in any response", async () => {
    const cookie = await signIn();
    const texts: string[] = [];
    for (const profile of ["account-478", "account-999", "invalid-key"]) {
      for (const body of [VALID_478, "{bad", "[]"]) {
        const response = await sendAs(cookie, profile, body);
        const text = await response.text();
        texts.push(text, JSON.stringify([...response.headers]));
        const sent = JSON.parse(text) as SendResult;
        if (sent.ingestEventId) texts.push(await (await statusAs(cookie, sent.ingestEventId, profile)).text());
      }
    }
    const all = texts.join("\n");
    for (const secret of [KEY_478, KEY_999, INVALID_DEMO_KEY, PASSCODE]) expect(all).not.toContain(secret);
  });
});
