# Decisions and assumptions (sender)

The decisions that shape this repo, condensed from the project-wide decision log. The
numbers match that log, so `ADR-022` in a code comment means the entry below. Decisions
that only concern the Integration API live in that repo.

## ADR-014: Exact decimal text (API rule the sender must respect)

The Integration API keeps the exact decimal text of numeric fields and rounds half-up
itself. The sender therefore never re-serializes a supplied payload: `JSON.stringify`
would rewrite numbers such as `-0.250` and change what the API stores.

## ADR-022: Credential strategy

- **Context.** The sender is public. A key in frontend code or in the repo is readable by
  anyone.
- **Decision.** A small server-side component (Next.js route handlers) holds the keys for
  accounts 478 and 999 in environment variables, read only by `server-only` modules. The
  browser chooses a profile (`account-478`, `account-999`, `invalid-key`), never a key.
  The invalid-key profile sends a fixed, well-formed key that matches no account.
- A demo passcode sets an HMAC-SHA256 signed, HttpOnly, SameSite=Strict cookie (`Secure`
  behind HTTPS), valid 12 hours. Sends, status reads and passcode attempts are
  rate-limited per client IP.
- Upstream calls don't follow redirects, and the status URL is built from a validated
  UUID, never taken from a response, so a key can't be sent to another host.
- **Alternative rejected.** A static page where the reviewer pastes a key. Simpler, but
  it needs CORS on the API and is clumsier to demo.
- **Consequences.** The API needs no CORS. The rate limiter is in memory, so it is per
  instance and resets on restart, which is fine for one demo instance.
  `npm run check:bundle` proves no secret reaches the browser. Keys are revocable after
  review.

## ADR-023: Two independent repositories

The exercise asks for two repos. The sender shares no code with the Integration API and
talks to it only over HTTP. It carries its own byte-identical, checksummed copies of the
supplied fixtures. A test fails if anything references the API repo.

## ADR-030: Stack, mock API and sample fidelity

- **Stack.** Next.js 16 (App Router) and TypeScript, with vitest and ESLint. Route
  handlers are the server-side component ADR-022 needs, and the UI is client components.
  It was chosen over a second FastAPI app for a conventional, independently deployable
  web app.
- **Tooling.** Versions are pinned to what runs on Node 22.3. The package declares
  `node >= 22`.
- **Status contract.** The status body was proposed by the sender and adopted by the API
  with small changes. The sender requires only a string `status` and reads every other
  field defensively. See [api-contract.md](api-contract.md).
- **Mock API.** `mock-api/` implements the HTTP contract only, with no transformation and
  only two rejections (no `DeviceId`, account mismatch). It exists to build and test the
  sender, never to judge integration accuracy.
- **Sample fidelity.** Sample mode slices each payload's text out of the fixture file
  (ADR-014).

## Deployment

The sender runs on Vercel as a single Next.js project. The Integration API, worker and
Postgres run on Render, with AWS SQS as the queue. See [deployment.md](deployment.md).

## Assumptions

- Reviewers share one demo passcode. There are no per-user accounts: the passcode only
  keeps casual visitors from spending the API keys.
- One sender instance is enough, so in-memory rate limits are acceptable.
- On Vercel or Render the client IP comes from the platform's forwarding header. Behind
  another proxy that header could be spoofed.
- Samples are sent one at a time in file order, because the duplicate and conflict
  samples depend on what arrived before them.
- A settled status can still change. When a matching message arrives later, the API's
  reconciliation can relabel an earlier event, so result rows have a Refresh button.
- Generated readings are realistic in shape (sample #1) and route, not in sensor physics.
  Their purpose is to exercise the API's validation and reconciliation.
