# Integration API contract, as the sender uses it

The sender talks to the Integration API only over HTTP. This file records exactly what it
relies on, so the two repos can be checked against each other. Fields marked
**proposed** were not yet implemented by the API when the sender was built; they were
written down here first so the API could adopt them.

## Authentication

Every request carries `x-api-key: pxk_…`. The key decides the account; the payload's
`AccountId` never does. The sender holds the keys server-side and the browser only
chooses a profile (account 478, account 999, or a deliberately invalid key).

## `POST /api/webhook/tive`

Body: the Tive payload, sent verbatim (the sender never re-serializes sample payloads).

| Response | Meaning | Sender shows |
|---|---|---|
| `202 {"ingest_event_id": "<uuid>", "status": "queued" \| "received", "status_url": "/api/ingestions/<uuid>"}` | Stored. `received` means the queue was down and the sweeper will enqueue it. | event id, then polls |
| `400` | Body is not JSON, or not a JSON object | "not stored" |
| `401` | Missing, unknown or revoked key | "not stored" |
| `413` | Body over 64 KiB | "not stored" |
| `503` | Database unavailable; retry | "not stored" |

Only `ingest_event_id` is required in the 202 body. `status_url` (**proposed**: a path
relative to the API base URL) is not followed: the sender always builds the status URL
from the id, so a key is never sent to a URL taken from a response.

## `GET /api/ingestions/{id}`

`404` for an unknown id **and** for another account's id. `200` body (**proposed** shape):

```json
{
  "ingest_event_id": "uuid",
  "status": "received | queued | processing | processed | partial | duplicate | conflict | rejected | failed",
  "received_at": "2026-12-20T18:00:00Z",
  "status_changed_at": "2026-12-20T18:00:01Z",
  "attempts": 1,
  "outcomes": { "sensor": "stored | duplicate | conflict | invalid", "location": "…" },
  "errors": { "identity": [Issue], "sensor": [Issue], "location": [Issue] },
  "warnings": [Issue],
  "sensor": { "...": "the PAXAFE sensor record (px-sensor-schema), or null" },
  "location": { "...": "the PAXAFE location record (px-location-schema), or null" },
  "metadata": { "probe_temperature": "9.94", "shipment_id": "…", "public_shipment_id": "…" },
  "conflicts": [
    { "part": "sensor", "kept_ingest_event_id": "uuid", "losing_ingest_event_id": "uuid",
      "differences": { "temperature": ["10.08", "10.00"] }, "detected_at": "…" }
  ]
}
```

`Issue` is `{"code", "field", "message", "raw"}`. `outcomes` is `null` when the event was
rejected before its parts were evaluated (identity error, account mismatch).

**How the sender parses it:** only a string `status` is required. Every other field is
optional and read defensively; errors may be grouped by part or a flat list; unknown
fields are ignored but still visible in the raw response view. A difference between this
shape and the API therefore degrades the results view instead of breaking it.

Polling stops at `processed`, `partial`, `duplicate`, `conflict`, `rejected` or `failed`,
or on a 4xx. Two of those can still change later (reconciliation when an earlier-received
message with the same natural key arrives; an operator redriving a `failed` event), so
the UI has a Refresh button.

## `GET /health`

Not used by the sender; it has its own `GET /api/health` for its host.
