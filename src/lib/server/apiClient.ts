import "server-only";

import {
  API_KEY_HEADER,
  INGESTION_PATH,
  WEBHOOK_PATH,
  isUuid,
  parseAccepted,
  parseIngestion,
} from "../contract";
import type { SendResult, StatusResult, UpstreamResult } from "../proxyTypes";

/**
 * The only code that talks to the Integration API. The key is added here, on the
 * server, and never appears in what these functions return.
 */

export const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_CHARS = 256 * 1024;

type Fetch = typeof fetch;

async function call(
  url: string,
  init: RequestInit,
  fetchImpl: Fetch,
  timeoutMs: number,
): Promise<UpstreamResult> {
  const started = Date.now();
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual", // never forward the key to wherever a redirect points
      cache: "no-store",
    });
    const text = (await response.text()).slice(0, MAX_RESPONSE_CHARS);
    let body: unknown = text;
    try {
      body = text === "" ? null : JSON.parse(text);
    } catch {
      // not JSON: keep the text
    }
    return { httpStatus: response.status, body, durationMs: Date.now() - started };
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    return {
      httpStatus: null,
      body: null,
      durationMs: Date.now() - started,
      transportError: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network",
    };
  }
}

/** POST a body (sent verbatim, even if it isn't valid JSON) to the webhook. */
export async function sendWebhook(
  apiUrl: string,
  key: string,
  body: string,
  fetchImpl: Fetch = fetch,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<SendResult> {
  const result = await call(
    `${apiUrl}${WEBHOOK_PATH}`,
    { method: "POST", headers: { "content-type": "application/json", [API_KEY_HEADER]: key }, body },
    fetchImpl,
    timeoutMs,
  );
  const accepted = result.httpStatus === 202 ? parseAccepted(result.body) : null;
  return {
    ...result,
    ingestEventId: accepted?.ingest_event_id ?? null,
    acceptedStatus: accepted?.status ?? null,
  };
}

/** GET one ingestion's status. `id` must be a UUID (it becomes part of the URL path). */
export async function getIngestion(
  apiUrl: string,
  key: string,
  id: string,
  fetchImpl: Fetch = fetch,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<StatusResult> {
  if (!isUuid(id)) throw new Error("ingestion id must be a UUID");
  const result = await call(
    `${apiUrl}${INGESTION_PATH}/${id}`,
    { method: "GET", headers: { [API_KEY_HEADER]: key, accept: "application/json" } },
    fetchImpl,
    timeoutMs,
  );
  return { ...result, ingestion: result.httpStatus === 200 ? parseIngestion(result.body) : null };
}
