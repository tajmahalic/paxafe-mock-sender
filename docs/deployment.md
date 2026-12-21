# Deployment

**Live:** https://paxafe-mock-sender.vercel.app (Vercel production, Node.js 22).
It talks to the hosted Integration API at https://paxafe-tive-api.onrender.com.

## How it is deployed

A Vercel project with the Next.js preset (Node 22.x), installed with `npm ci` and built
with `npm run build`.

The project is connected to this GitHub repository:

- A pull request gets a preview deployment. Previews sit behind Vercel's login and have
  no environment variables, so they show the "not configured" page. That is expected.
- A merge to the production branch (`main`, Vercel's default) deploys production.

The production build live on 2026-12-20 was deployed with the Vercel CLI from `main` at
`1fa17ed`, before the Git connection was made. To deploy by hand:

```bash
npx vercel deploy --prod
```

Any other host that runs Node 22 works too: `npm ci`, `npm run build`, `npm start`.

## Environment

Set these as server-side (sensitive) production variables. Never give them the
`NEXT_PUBLIC_` prefix, because that would ship them to the browser.

| Variable | Value |
|---|---|
| `PAXAFE_API_URL` | HTTPS base URL of the Integration API, without a path. Use the API whose worker consumes its queue. |
| `PAXAFE_KEY_ACCOUNT_478` | Key issued by that API for account 478 |
| `PAXAFE_KEY_ACCOUNT_999` | A separate key issued by that API for account 999 |
| `DEMO_PASSCODE` | Random shared passcode for the sign-in page |
| `SESSION_SECRET` | A separate random secret of at least 32 characters. It signs the session cookie. |

The invalid-key profile is built in and needs no variable. Environment changes take
effect on the next deployment.

### Creating the passcode and session secret

Generate both locally and paste them into the host's environment settings. Keep a copy
somewhere private (a password manager), because sensitive Vercel variables can't be read
back:

```bash
node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))"   # DEMO_PASSCODE
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # SESSION_SECRET
```

Give the passcode to reviewers through a separate channel, never in the repo. Changing
`SESSION_SECRET` signs everyone out; changing `DEMO_PASSCODE` only affects new sign-ins.

### API keys

Issue one key per account on the Integration API (`make key ACCOUNT=478 NAME=mock-sender`,
then the same for 999, run where the API's `DATABASE_URL` points at its database). Each key
is printed once. Keep the sender's keys separate from the keys you give reviewers, so
either set can be revoked alone.

## Hosting limits (as deployed for the submission)

- **The API is on Render's free plan.** After about 15 minutes without traffic, Render
  stops it, and the next request waits while it starts again, which can take about a
  minute. The sender gives up on an upstream call after 10 s, so the first send after an
  idle spell can show a timeout. Open https://paxafe-tive-api.onrender.com/health first
  and wait for it to answer, then use the sender. The free plan's 0.15 CPU also caps
  webhook throughput at about 16 requests per second; that limit is unrelated to the
  sender.
- **The worker is on Render's Starter plan and always running**, so queued events are
  processed as soon as the API has accepted them.
- **The API's Postgres is on Render's free plan, which expires on 2027-01-19.** After
  that the hosted API can't store or read events until the database is upgraded or
  replaced.
- **The sender (Vercel) doesn't sleep**, but its rate limits are kept in memory per
  instance (see the README).

## Checking a deployment

1. `GET /api/health` returns `{"ok": true, "configured": true}`.
2. Open the site in a fresh browser session and sign in with the passcode.
3. Send **Standard Temperature Shipment** as **Account 478**. Expect webhook `202`,
   then a settled status. **Details** shows the status body and the PAXAFE records.
4. The invalid-key profile shows webhook `401`, and nothing is stored.
5. Reading an account 478 event with the account 999 profile shows upstream `404`.

On a database that already holds the samples, re-sending them gives `duplicate` and
`conflict` rather than `processed`. That is the API's idempotency working, not a fault.

## Verified on the hosted stack (2026-12-20)

These results come from the deployed sender's own routes, with the samples sent as exact
text:

- All 13 samples as account 478 got `202 queued` and settled within about 2 s, matching
  a second run on a database that already held them: #2 and #9 `conflict`; #5, #10 and
  #13 `rejected`; the rest `duplicate`.
- Sample #1 with a fresh timestamp was `processed`, with sensor and location records.
- #10 as account 999 got `202`. A 478 event read with the 999 profile got `404`.
- The invalid key got `401`, and nothing was stored. Truncated JSON got `400`. A 70 KiB
  body got `413`. An unknown id got `404`. A request without a session got `401`.
