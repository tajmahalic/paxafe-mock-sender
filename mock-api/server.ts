/**
 * A stand-in for the Integration API, implementing only its HTTP contract (workspace
 * ARCHITECTURE §4 and docs/api-contract.md) so the sender can be built and tested before
 * the real API exists.
 *
 * Deliberately NOT the API's business rules: there is no transformation, no duplicate or
 * conflict handling, and no validation beyond what the contract puts at the webhook.
 * Events become `rejected` only for the two ingestion-level reasons a sender can't miss
 * (no DeviceId, AccountId ≠ key's account), and everything else becomes `processed` with
 * a `mock_api` warning. Never use it to judge integration accuracy.
 */

import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface MockApiOptions {
  /** key → account id */
  keys: Record<string, number>;
  /** How long an event stays `queued` before it reads as settled. */
  processingDelayMs?: number;
  /** Simulate the database being down: the webhook answers 503 and stores nothing. */
  databaseDown?: boolean;
  now?: () => number;
}

interface StoredEvent {
  id: string;
  accountId: number;
  receivedAt: number;
  payload: Record<string, unknown>;
}

export const MAX_BODY_BYTES = 64 * 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Read the body, keeping at most `limit` bytes; `tooLarge` when it was longer. */
function readBody(req: IncomingMessage, limit: number): Promise<{ body: Buffer; tooLarge: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
    });
    req.on("end", () => resolve({ body: Buffer.concat(chunks), tooLarge: size > limit }));
    req.on("error", reject);
  });
}

function settle(event: StoredEvent) {
  const issue = (code: string, field: string, message: string) => ({ code, field, message, raw: null });
  const payloadAccount = event.payload.AccountId;
  if (typeof event.payload.DeviceId !== "string") {
    return { status: "rejected", outcomes: null, errors: { identity: [issue("missing", "DeviceId", "DeviceId is required")] } };
  }
  if (payloadAccount !== undefined && payloadAccount !== event.accountId) {
    return {
      status: "rejected",
      outcomes: null,
      errors: { identity: [issue("account_mismatch", "AccountId", `payload AccountId does not match the key's account`)] },
    };
  }
  return { status: "processed", outcomes: { sensor: "stored", location: "stored" }, errors: { identity: [], sensor: [], location: [] } };
}

export function createMockApi(options: MockApiOptions): Server {
  const events = new Map<string, StoredEvent>();
  const now = options.now ?? Date.now;
  const delay = options.processingDelayMs ?? 1000;

  const accountFor = (req: IncomingMessage): number | null => {
    const key = req.headers["x-api-key"];
    return typeof key === "string" && key in options.keys ? options.keys[key]! : null;
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://mock");

    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { status: "ok", mock: true });

    if (req.method === "POST" && url.pathname === "/api/webhook/tive") {
      const accountId = accountFor(req);
      const { body: raw, tooLarge } = await readBody(req, MAX_BODY_BYTES);
      if (accountId === null) return send(res, 401, { detail: "invalid or missing API key" });
      if (tooLarge) return send(res, 413, { detail: "body too large" });
      let payload: unknown;
      try {
        payload = JSON.parse(raw.toString("utf8"));
      } catch {
        return send(res, 400, { detail: "body is not valid JSON" });
      }
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        return send(res, 400, { detail: "body must be a JSON object" });
      }
      if (options.databaseDown) return send(res, 503, { detail: "database unavailable" });
      const id = randomUUID();
      events.set(id, { id, accountId, receivedAt: now(), payload: payload as Record<string, unknown> });
      return send(res, 202, { ingest_event_id: id, status: "queued", status_url: `/api/ingestions/${id}` });
    }

    const match = /^\/api\/ingestions\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && match) {
      const accountId = accountFor(req);
      if (accountId === null) return send(res, 401, { detail: "invalid or missing API key" });
      const event = events.get(match[1]!);
      if (!event || event.accountId !== accountId) return send(res, 404, { detail: "not found" });
      const received = new Date(event.receivedAt).toISOString();
      const base = { ingest_event_id: event.id, received_at: received, attempts: 0, warnings: [], sensor: null, location: null, metadata: null, conflicts: [] };
      if (now() - event.receivedAt < delay) {
        return send(res, 200, { ...base, status: "queued", status_changed_at: received, outcomes: null, errors: { identity: [], sensor: [], location: [] } });
      }
      return send(res, 200, {
        ...base,
        ...settle(event),
        attempts: 1,
        status_changed_at: new Date(event.receivedAt + delay).toISOString(),
        warnings: [{ code: "mock_api", field: "", message: "Mock API: the payload was not transformed or stored", raw: null }],
      });
    }

    send(res, 404, { detail: "not found" });
  });
}

/** Start on a port (0 = any free port); resolves to the base URL. */
export function listen(server: Server, port = 0, host = "127.0.0.1"): Promise<string> {
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const { port: actual } = server.address() as AddressInfo;
      resolve(`http://${host}:${actual}`);
    });
  });
}
