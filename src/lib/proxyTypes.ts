/** Shapes the sender's own routes return to the browser. Never contain API keys. */

import type { Ingestion } from "./contract";

export interface UpstreamResult {
  /** HTTP status from the Integration API, or null if it couldn't be reached. */
  httpStatus: number | null;
  /** Parsed JSON body, or the text if it wasn't JSON. */
  body: unknown;
  durationMs: number;
  /** Set when the API couldn't be reached: "timeout" or "network". */
  transportError?: "timeout" | "network";
}

export interface SendResult extends UpstreamResult {
  ingestEventId: string | null;
  /** The status the 202 reported (queued, or received when SQS was down). */
  acceptedStatus: string | null;
}

export interface StatusResult extends UpstreamResult {
  ingestion: Ingestion | null;
}
