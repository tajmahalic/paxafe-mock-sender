import { createServer } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getIngestion, sendWebhook } from "@/lib/server/apiClient";
import { INVALID_DEMO_KEY } from "@/lib/server/profiles";

import { listen } from "../../mock-api/server";
import { KEY_478, KEY_999, startMockApi } from "../helpers/mockApi";

/** The API client against the mock API over real HTTP: every contract case in docs/api-contract.md. */
describe("apiClient against the mock API", () => {
  let api: Awaited<ReturnType<typeof startMockApi>>;
  beforeAll(async () => (api = await startMockApi()));
  afterAll(() => api.close());

  const valid = JSON.stringify({ DeviceId: "866088073468499", DeviceName: "G1", AccountId: 478 });

  it("202: returns the event id and accepted status", async () => {
    const result = await sendWebhook(api.url, KEY_478, valid);
    expect(result.httpStatus).toBe(202);
    expect(result.ingestEventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.acceptedStatus).toBe("queued");
  });

  it("401 for an unknown key", async () => {
    const result = await sendWebhook(api.url, INVALID_DEMO_KEY, valid);
    expect(result).toMatchObject({ httpStatus: 401, ingestEventId: null });
  });

  it.each(["not json", "[1,2]", '"text"', ""])("400 for body %j", async (body) => {
    expect((await sendWebhook(api.url, KEY_478, body)).httpStatus).toBe(400);
  });

  it("413 for a body over 64 KiB", async () => {
    const big = JSON.stringify({ DeviceId: "1", Padding: "x".repeat(64 * 1024) });
    expect((await sendWebhook(api.url, KEY_478, big)).httpStatus).toBe(413);
  });

  it("reads the settled status, and 404 for another account's event", async () => {
    const sent = await sendWebhook(api.url, KEY_478, valid);
    const status = await getIngestion(api.url, KEY_478, sent.ingestEventId!);
    expect(status.httpStatus).toBe(200);
    expect(status.ingestion?.status).toBe("processed");
    const other = await getIngestion(api.url, KEY_999, sent.ingestEventId!);
    expect(other).toMatchObject({ httpStatus: 404, ingestion: null });
  });

  it("refuses a non-UUID id before making a request", async () => {
    await expect(getIngestion(api.url, KEY_478, "../../health")).rejects.toThrow(/UUID/);
  });
});

describe("apiClient transport failures", () => {
  it("503 when the database is down", async () => {
    const api = await startMockApi({ databaseDown: true });
    try {
      expect((await sendWebhook(api.url, KEY_478, "{}")).httpStatus).toBe(503);
    } finally {
      await api.close();
    }
  });

  it("reports an unreachable API as a network error", async () => {
    const result = await sendWebhook("http://127.0.0.1:9", KEY_478, "{}");
    expect(result).toMatchObject({ httpStatus: null, transportError: "network", ingestEventId: null });
  });

  it("times out a slow API", async () => {
    const hanging = createServer(() => {});
    const url = await listen(hanging);
    try {
      const result = await sendWebhook(url, KEY_478, "{}", fetch, 200);
      expect(result.transportError).toBe("timeout");
    } finally {
      hanging.closeAllConnections();
      hanging.close();
    }
  });

  it("does not follow redirects, so the key is never sent elsewhere", async () => {
    let followed = false;
    const target = createServer((_, res) => {
      followed = true;
      res.end("{}");
    });
    const targetUrl = await listen(target);
    const redirector = createServer((_, res) => {
      res.writeHead(307, { location: `${targetUrl}/steal` });
      res.end();
    });
    const url = await listen(redirector);
    try {
      const result = await sendWebhook(url, KEY_478, "{}");
      expect(result.httpStatus).toBe(307);
      expect(followed).toBe(false);
    } finally {
      redirector.close();
      target.close();
    }
  });

  it("keeps a non-JSON response as text", async () => {
    const server = createServer((_, res) => {
      res.writeHead(502, { "content-type": "text/html" });
      res.end("<h1>Bad gateway</h1>");
    });
    const url = await listen(server);
    try {
      expect(await sendWebhook(url, KEY_478, "{}")).toMatchObject({ httpStatus: 502, body: "<h1>Bad gateway</h1>" });
    } finally {
      server.close();
    }
  });
});
