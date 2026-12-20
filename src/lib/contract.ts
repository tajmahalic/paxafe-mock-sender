/**
 * The Integration API's HTTP contract, as the sender relies on it.
 *
 * Source: the workspace ARCHITECTURE §4 (webhook) and the proposed status response in
 * docs/api-contract.md. The status body is parsed defensively (`parseIngestion`): only
 * `status` is required, everything else is optional, and unknown fields are kept in the
 * raw body the UI shows. A small change to the API's shape therefore degrades the view
 * instead of breaking it.
 */

export const WEBHOOK_PATH = "/api/webhook/tive";
export const INGESTION_PATH = "/api/ingestions";
export const API_KEY_HEADER = "x-api-key";

/** The API refuses bodies above this size with 413 (ARCHITECTURE §4). */
export const API_MAX_BODY_BYTES = 64 * 1024;

export const INGESTION_STATUSES = [
  "received",
  "queued",
  "processing",
  "processed",
  "partial",
  "duplicate",
  "conflict",
  "rejected",
  "failed",
] as const;
export type IngestionStatus = (typeof INGESTION_STATUSES)[number];

/**
 * Statuses at which polling stops. Two caveats (ARCHITECTURE §9): a later event with the
 * same natural key can still move processed/partial/duplicate/conflict (reconciliation),
 * and an operator DLQ redrive can move `failed` back to processing. The UI offers a
 * manual refresh for that reason.
 */
export const SETTLED_STATUSES: ReadonlySet<string> = new Set([
  "processed",
  "partial",
  "duplicate",
  "conflict",
  "rejected",
  "failed",
]);

export function isSettled(status: string | null | undefined): boolean {
  return status != null && SETTLED_STATUSES.has(status);
}

export interface Issue {
  code?: string;
  field?: string;
  message?: string;
  raw?: unknown;
}

export interface Ingestion {
  ingest_event_id?: string;
  status: string;
  received_at?: string;
  status_changed_at?: string;
  attempts?: number;
  outcomes?: Record<string, string | null> | null;
  errors?: Record<string, Issue[]> | Issue[];
  warnings?: Issue[];
  sensor?: Record<string, unknown> | null;
  location?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  conflicts?: unknown[];
}

/** Body of the webhook's 202 response. */
export interface Accepted {
  ingest_event_id: string;
  status?: string;
  status_url?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The 202 body, or null if it lacks a usable event id. */
export function parseAccepted(body: unknown): Accepted | null {
  if (!isObject(body) || !isUuid(body.ingest_event_id)) return null;
  return {
    ingest_event_id: body.ingest_event_id,
    status: typeof body.status === "string" ? body.status : undefined,
    status_url: typeof body.status_url === "string" ? body.status_url : undefined,
  };
}

/** A status body, or null if it has no string `status`. Other fields are best effort. */
export function parseIngestion(body: unknown): Ingestion | null {
  if (!isObject(body) || typeof body.status !== "string") return null;
  return body as unknown as Ingestion;
}

/** Errors may arrive grouped by part ({identity: [...], sensor: [...]}) or as one list. */
export function flattenErrors(errors: Ingestion["errors"]): Array<Issue & { part?: string }> {
  if (!errors) return [];
  if (Array.isArray(errors)) return errors.filter(isObject) as Issue[];
  if (!isObject(errors)) return [];
  return Object.entries(errors).flatMap(([part, list]) =>
    Array.isArray(list) ? list.filter(isObject).map((issue) => ({ ...(issue as Issue), part })) : [],
  );
}
