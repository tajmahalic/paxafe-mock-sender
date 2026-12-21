# Integration API contract, as the sender uses it

The sender talks to the Integration API over HTTP. This is the contract it relies on,
as implemented by the hosted API. The sender proposed the status body, and the API adopted
it with the changes noted below.

## Authentication

Every request carries `x-api-key: pxk_…`. The key decides the account; the payload's
`AccountId` never does. The sender holds the keys server-side and the browser only
chooses a profile (account 478, account 999, or a deliberately invalid key).

## `POST /api/webhook/tive`

Body: the Tive payload, sent verbatim (the sender never re-serializes sample payloads).

| Response | Meaning | Sender shows |
|---|---|---|
| `202 {"ingest_event_id": "<uuid>", "status": "queued" \| "received", "status_url": "/api/ingestions/<uuid>"}` | Stored. `received` means the queue was down and the sweeper will enqueue it. | event id, then polls |
| `400` | Body is invalid JSON, is not a JSON object, or cannot be stored in Postgres | "not stored" |
| `401` | Missing, unknown or revoked key | "not stored" |
| `413` | Body over 64 KiB | "not stored" |
| `503` | Database unavailable; retry | "not stored" |

A `202` confirms storage and reports whether the event reached SQS. The sender
builds the status URL from `ingest_event_id` and reads the live state there.

For `400`, `401`, `404`, `413`, and `503`, the API returns
`{"error":{"code":"…","message":"…"},"request_id":"…"}`. The sender shows the
envelope in the raw response view. Unstorable payloads return `400` with
`unstorable_text`, `number_out_of_range`, or `too_deep`.

## `GET /api/ingestions/{id}`

`404` covers malformed IDs, unknown IDs, and IDs owned by another account.
A pending event (`received`, `queued`, or `processing`) returns `200` with
this shape:

```json
{
  "ingest_event_id": "33333333-3333-4333-8333-333333333333",
  "status": "queued",
  "received_at": "2026-12-20T18:00:00Z",
  "status_changed_at": "2026-12-20T18:00:01Z",
  "attempts": 0,
  "outcomes": null,
  "errors": { "identity": [], "sensor": [], "location": [], "processing": [] },
  "warnings": [],
  "sensor": null,
  "location": null,
  "metadata": { "probe_temperature": null, "shipment_id": null, "public_shipment_id": null },
  "conflicts": []
}
```

All four error groups are always present. Identity, sensor, and location issues
carry `code`, `field`, `message`, and `raw`. Worker failures in `errors.processing`
carry `code` and `message`.

Once processed, the body carries per-part outcomes (`stored`, `duplicate`, `conflict`, or
`invalid`), warnings, PAXAFE records, metadata, and conflict entries as
applicable. `outcomes` stays null when neither part has been evaluated.
`metadata.probe_temperature` is an exact decimal string when present.
Conflict entries include `part`, `kept_ingest_event_id`, `losing_ingest_event_id`,
`differences`, and `detected_at`.

The sender requires a string `status` and reads the remaining fields defensively.
Polling stops at `processed`, `partial`, `duplicate`, `conflict`, `rejected`, or
`failed`, or when the API returns a 4xx. The Refresh button reads status again
after reconciliation or an operator retry.

A sender-side `401` stops polling and shows the session-expired message. A
sender-side `429` displays a rate-limit message and waits at least as long as
`Retry-After` specifies. If that wait reaches the 60-second polling deadline,
polling ends without another request. Transient network
errors and upstream 5xx responses use backoff. The sender rate limit is in memory
and applies per instance.

## `GET /health`

Not used by the sender; it has its own `GET /api/health` for its host.
