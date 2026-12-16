# PAXAFE Mock Tive Sender

Generates Tive-format webhook payloads, sends them to the PAXAFE Integration API, and
shows how each one was processed.

> **Status: not started.** Planned for Phase 6 (see the workspace `PLAN.md`). This repo
> exists so both repositories are in place from the start.

## Planned scope

- **Sample mode:** send any of the 13 supplied sample payloads (copied in with checksums).
- **Generate mode:** simulate a device route with configurable readings and fault injection
  (out-of-range values, numeric strings, epoch in seconds, missing fields, duplicates, conflicts).
- **Results:** poll the API's ingestion status endpoint and show the status, warnings,
  errors, stored records and conflicts.

## Credentials (design constraint)

API keys are **never** embedded in frontend code, committed, or shipped in a build artifact.
The proposed approach: a small server-side component holds keys in environment variables,
and the browser selects an account *profile*. To be confirmed in Phase 6.

## Independence

This repo talks to the Integration API only over HTTP and shares no code with it.
