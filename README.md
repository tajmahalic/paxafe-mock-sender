# PAXAFE Mock Tive Sender

Generates Tive-format webhook payloads, sends them to the PAXAFE Integration API, and
shows how each one was processed.

- **Sample mode:** the 13 supplied payloads, sent as their exact original text.
- **Generate mode:** a simulated device travelling a route, with per-reading fault
  injection (14 fault kinds, seeded so a batch can be reproduced).
- **Account profiles:** account 478, account 999, and an invalid key. Keys never reach
  the browser.
- **Results:** webhook response per message, then the ingestion status polled until it
  settles: outcomes, errors, warnings, the stored PAXAFE records and conflicts.

Next.js 16 (App Router) and TypeScript. One small server, no database.

## Live demo

- **Sender:** https://paxafe-mock-sender.vercel.app. The demo passcode is supplied with
  the submission.
- **Integration API it sends to:** https://paxafe-tive-api.onrender.com
  (repo: [paxafe-tive-integration](https://github.com/tajmahalic/paxafe-tive-integration)).

The API runs on Render's free plan and sleeps when idle. If the first send times out,
open its `/health` URL, wait for it to answer (up to about a minute), and send again.
See [docs/deployment.md](docs/deployment.md#hosting-limits-as-deployed-for-the-submission).

Try **Sample mode** as **Account 478**, then sample #10 as **Account 999**, then the
**Invalid key** profile. The hosted database keeps every run, so samples that were sent
before settle as `duplicate` or `conflict`. To see `processed`, use **Generate mode**.
Its default start time follows the clock, so a fresh page load gives new readings.

Reviewers can also call the API directly with their own keys; see the API repo's README.

| Doc | What it covers |
|---|---|
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decisions and assumptions behind the sender |
| [docs/api-contract.md](docs/api-contract.md) | The API contract the sender relies on |
| [docs/deployment.md](docs/deployment.md) | How it is deployed and what was verified on the hosted stack |

## Quick start (against the bundled mock API)

Needs Node 22 or later and npm 10.9 or later.

```bash
npm install
cp .env.example .env.local
npm run mock-api        # terminal 1: mock Integration API on http://localhost:8000
npm run dev             # terminal 2: sender on http://localhost:3000
```

Open http://localhost:3000 and enter the passcode from `.env.local`
(`change-me-local-passcode`).

The mock API (`mock-api/`) implements the HTTP contract only. It does no
transformation and none of the API's rules: an event is `rejected` if it has no
`DeviceId` or its `AccountId` differs from the key's account, and `processed` otherwise,
with a `mock_api` warning. Use it to exercise the sender, never to judge integration
accuracy.

## Against the real Integration API

In `paxafe-tive-integration`, create a key per account (each is printed once):

```bash
make key ACCOUNT=478 NAME=mock-sender
```

```bash
make key ACCOUNT=999 NAME=mock-sender
```

Then set `PAXAFE_API_URL` (for example `http://localhost:8000`) and the two
`PAXAFE_KEY_ACCOUNT_*` values in `.env.local`, and run `npm run dev`.

## Deploying your own

1. Deploy the Integration API and its worker first, and issue a key for each account.
2. Create a Vercel project (or any Node 22 host) from this repo.
3. Set the variables below as server-side secrets. Generate `DEMO_PASSCODE` and
   `SESSION_SECRET` with the commands in [docs/deployment.md](docs/deployment.md).
4. Deploy, then check `GET /api/health` returns `{"ok": true, "configured": true}`, and
   sign in with the passcode.

## Configuration

All server-side; nothing here is sent to the browser. See `.env.example`.

| Variable | Required | Purpose |
|---|---|---|
| `PAXAFE_API_URL` | yes | Integration API base URL, http(s), no trailing slash needed |
| `PAXAFE_KEY_ACCOUNT_478` | for that profile | API key for account 478 |
| `PAXAFE_KEY_ACCOUNT_999` | for that profile | API key for account 999 |
| `DEMO_PASSCODE` | yes | Shared passcode that unlocks the UI |
| `SESSION_SECRET` | yes | Signs the session cookie; at least 32 characters |
| `RATE_LIMIT_SENDS_PER_MINUTE` | no (60) | Per client IP |
| `RATE_LIMIT_STATUS_PER_MINUTE` | no (600) | Per client IP; polling uses this |
| `RATE_LIMIT_LOGINS_PER_MINUTE` | no (10) | Per client IP; limits passcode guessing |

If a required variable is missing the page lists which ones (names only), and every route
answers `503`. A profile whose key is unset shows as "not configured".

## How credentials are handled

The sender is meant to be public, so API keys can't live in the browser ([ADR-022](docs/DECISIONS.md#adr-022-credential-strategy)):

1. Keys are environment variables read only by modules under `src/lib/server/`, each
   marked `server-only` (importing one from a client component fails the build).
2. The browser picks a **profile id**. `POST /api/send` and `GET /api/ingestions/{id}`
   look up the key on the server and call the API. Responses carry the API's status and
   body, never the key.
3. The UI is behind a demo passcode. A correct passcode sets an HttpOnly, SameSite=Strict
   cookie signed with HMAC-SHA256 (`Secure` behind HTTPS), valid 12 hours.
4. Sends, status reads and passcode attempts are rate-limited per client IP.
5. Upstream calls don't follow redirects, and the status URL is built from a validated
   UUID, never taken from a response, so a key can't be sent elsewhere.
6. The "invalid key" profile sends a fixed, well-formed key that matches no account, to
   show the API's `401`.

Limits, stated plainly: the rate limiter is in memory, so it is per instance and resets on
restart; behind a host other than Render or Vercel the client IP comes from a
client-controlled header. Both are acceptable for a single-instance demo.

`npm run check:bundle` proves the keys stay on the server: it builds with sentinel
values for every secret, scans everything under `.next/static`, then starts the app,
signs in and scans the rendered HTML. (Verified to fail when a key is deliberately passed
to a client component.)

## Sample mode

`fixtures/supplied/` holds byte-identical copies of the supplied
`sample-tive-payloads.json` and `tive-incoming-schema.json`, with `SHA256SUMS` (checked by
a test). Each payload is sliced out of the file as text rather than re-serialized, because
`JSON.stringify` would rewrite numbers such as `-0.250` and the API keeps exact decimal
text. Samples are sent one at a time in order, because order matters for the duplicate and
conflict samples.

## Generate mode

`src/lib/generate/` is pure and deterministic: same config and seed, same bodies. It runs
in the browser (nothing secret is involved) and in tests. A batch is a device on one of
three routes taken from the samples' places, one reading per interval; a clean reading is
shaped like sample #1 and validates against the supplied Tive schema (tested).

| Fault | What changes | Modelled on |
|---|---|---|
| Numeric strings | `Temperature.Celsius`, `Cellular.Dbm` as strings | #8 |
| Epoch in seconds | `EntryTimeEpoch` in seconds | #6 |
| UTC mismatch | `EntryTimeUtc` 5 h behind the epoch | #12 |
| Probe fault code | `ProbeTemperature.Celsius` 327.67 or -32768 | #4, #7 |
| Latitude / longitude out of range | 95 / -200 | #2, #9 |
| Missing Location / Temperature / DeviceId | section or field removed | #5, #13 |
| Account mismatch | `AccountId` = 1 | — |
| Duplicate | the same bytes sent again | — |
| Conflict | same device and timestamp, temperature +1.5 °C | #1/#2 |
| Invalid JSON | body truncated (API: 400) | — |
| Oversized body | padding past 64 KiB (API: 413) | — |

"Send in shuffled order" sends the batch out of time order, which exercises the API's
earliest-received reconciliation.

## Results and polling

Messages are sent sequentially; each accepted one is polled through the sender's proxy
with backoff (0.5 s, growing to 5 s, 60 s deadline) until it reaches `processed`,
`partial`, `duplicate`, `conflict`, `rejected` or `failed`, or the API answers 4xx.
A sender-side `401` stops polling and prompts the user to sign in again.
A sender-side `429` shows a rate-limit message and honors `Retry-After` if another
poll fits within the deadline. Transient network errors and upstream 5xx responses
use the same backoff.
Reconciliation can still change a settled status when a matching message arrives later,
so rows have a Refresh button. The status body is parsed defensively; see
[docs/api-contract.md](docs/api-contract.md) for what the sender relies on.

## Load testing

Two command-line tools for load-testing the Integration API over HTTP. Neither is part of
the web app, and neither runs in the browser.

```bash
npm run workload -- --events 1000 --concurrency 10 --env-file .env.load
```

- **What it does:** sends N generated events at concurrency C, each with a fresh device
  id, then polls every event's status until it settles.
- **The report:** a JSON report with the send rate, HTTP latency percentiles, errors,
  processing time from `received_at` to the final status, queue drain time and the
  worker's events per second. The key is never printed.
- **Options:**
  - `--api-url`: defaults to `PAXAFE_API_URL`;
  - `--key-var`: the variable holding the key, default `LOAD_TEST_API_KEY`;
  - `--timeout-s`: how long to wait for events to settle, default 900;
  - `--request-timeout-s`: the limit for one HTTP request, default 10. Status reads are
    also cut short at the `--timeout-s` deadline;
  - `--poll-concurrency`, `--label` and `--out`.
- **Status polling starts after the sends finish**, so the send rate measures submission
  alone.
- **What counts as an error:** `errorRate` is the share of events that never settled or
  settled as `failed`. `rejected`, `partial`, `duplicate` and `conflict` are the API's
  answers, not errors. Fresh generated events should all be `processed`, so read
  `byStatus` alongside it.
- **`pollErrors`:** counts status reads that didn't return 200, by HTTP status,
  `timeout` or `network`. A steady stream of 401, 429 or 5xx there explains events left
  unsettled at the timeout.

```bash
scripts/benchmark-sweep.sh results/ "1:120 5:500 10:1000 20:1000 50:1000"
```

The sweep runs one workload per `concurrency:events` pair, pausing between runs (set
`PAUSE_SECONDS`, default 45). It stops with a non-zero exit if a run fails or leaves any
event not accepted, not settled within `SETTLE_TIMEOUT_S` (default 900) or `failed`, so a
bad run never feeds into the next. Set `ENV_FILE` to read the key from a file. If
`SQS_QUEUE_URL` is set and the AWS CLI is signed in, it also samples queue depth every
2 s into `sqs.csv`.

Use a dedicated key on a dedicated account for load tests. Put it in a file such as
`.env.load` (one `LOAD_TEST_API_KEY=...` line); `.gitignore` already covers `.env.*`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Sender in development mode |
| `npm run mock-api` | Mock Integration API (`MOCK_API_PORT`, default 8000; `MOCK_API_KEYS`, `MOCK_API_DELAY_MS`, `MOCK_API_DB_DOWN=1`) |
| `npm run check` | Lint + typecheck + tests: run before calling anything done |
| `npm test` | Tests only (vitest) |
| `npm run check:bundle` | Production build + proof that no secret reaches the browser |
| `npm run build` / `npm start` | Production build and server |
| `npm run workload` | Concurrent synthetic load against an Integration API (see Load testing) |

## Tests

`tests/` (vitest, no services needed; the mock API is started in-process on a free port):

- fixtures match `SHA256SUMS`; all 13 samples extracted as exact text
- generator: determinism, schema validity, timing, route endpoints, every fault kind, config validation
- polling: settle, backoff, final 4xx, transient errors, deadline, abort
- server: config, profiles, session signing/expiry/tampering, rate limiting, API client
  against the mock API for 202/400/401/404/413/503, timeouts, unreachable API, redirects
- routes: the sender's own endpoints end to end, including "no key or passcode appears in
  any response"
- boundaries: server modules are `server-only`, client components import none of them,
  only the config module reads env vars, nothing references the integration repo

## Layout

```
src/lib/contract.ts         API contract types and defensive parsing
src/lib/samples.ts          exact-text sample extraction
src/lib/generate/           route simulation and fault injection (pure)
src/lib/poll.ts             polling with backoff (transport-agnostic)
src/lib/server/             config, profiles, session, rate limit, API client (server-only)
src/app/api/                sender routes: session, send, ingestions/[id], health
src/app/components/         client UI
mock-api/                   stand-in Integration API (contract only)
scripts/check-bundle.mjs    secrets-in-browser check
fixtures/supplied/          supplied files + SHA256SUMS
```

## Independence

This repo talks to the Integration API only over HTTP and shares no code with it. Expected
outcomes for each sample live in the API repo's tests, not here.
