"use client";

import { Fragment, useState } from "react";

import { flattenErrors, type Issue } from "@/lib/contract";
import { PROFILE_LABELS } from "@/lib/profiles";

import type { ResultRow } from "./useResults";

interface Props {
  rows: ResultRow[];
  onRefresh: (row: ResultRow) => void;
  onClear: () => void;
}

const HTTP_MEANING: Record<number, string> = {
  202: "accepted",
  400: "not a JSON object",
  401: "key refused",
  404: "not found (or another account's event)",
  413: "body too large",
  503: "API unavailable, retry",
};

function httpLabel(status: number | null | undefined, transportError?: string): string {
  if (transportError) return transportError === "timeout" ? "timed out" : "unreachable";
  if (status == null) return "…";
  return `${status} ${HTTP_MEANING[status] ?? ""}`.trim();
}

function statusText(row: ResultRow): string {
  if (row.senderError) return "sender error";
  const status = row.status?.ingestion?.status;
  if (status) return row.phase === "timeout" ? `${status} (stopped polling)` : status;
  if (row.status && row.status.httpStatus !== 200) return httpLabel(row.status.httpStatus, row.status.transportError);
  if (row.phase === "sending") return "sending…";
  if (row.phase === "polling") return row.send?.acceptedStatus ?? "polling…";
  if (row.phase === "not-accepted") return "not stored";
  return row.phase;
}

function IssueList({ title, issues }: { title: string; issues: Array<Issue & { part?: string }> }) {
  if (issues.length === 0) return null;
  return (
    <div>
      <h4>{title}</h4>
      <ul>
        {issues.map((issue, i) => (
          <li key={i}>
            {issue.part && <span className="tag">{issue.part}</span>} <code>{issue.code ?? "?"}</code>{" "}
            {issue.field && <code>{issue.field}</code>} {issue.message}
            {issue.raw !== undefined && issue.raw !== null && <span className="muted"> (raw: {JSON.stringify(issue.raw)})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Json({ title, value }: { title: string; value: unknown }) {
  if (value === undefined) return null;
  return (
    <div>
      <h4>{title}</h4>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}

function Detail({ row }: { row: ResultRow }) {
  const ingestion = row.status?.ingestion;
  return (
    <div className="detail">
      {row.senderError && <p className="error">{row.senderError}</p>}
      {row.send && (
        <p>
          Webhook: <strong>{httpLabel(row.send.httpStatus, row.send.transportError)}</strong> in {row.send.durationMs} ms
          {row.faults.length > 0 && <> · injected: {row.faults.join(", ")}</>}
        </p>
      )}
      {ingestion && (
        <>
          <p>
            Status <span className={`badge ${ingestion.status}`}>{ingestion.status}</span>
            {ingestion.outcomes && (
              <> · outcomes: {Object.entries(ingestion.outcomes).map(([part, o]) => `${part} ${o ?? "—"}`).join(", ")}</>
            )}
            {ingestion.attempts !== undefined && <> · attempts {ingestion.attempts}</>}
            {" "}· polled {row.polls}×
          </p>
          <IssueList title="Errors" issues={flattenErrors(ingestion.errors)} />
          <IssueList title="Warnings" issues={Array.isArray(ingestion.warnings) ? ingestion.warnings : []} />
          <div className="records">
            <Json title="PAXAFE sensor record" value={ingestion.sensor} />
            <Json title="PAXAFE location record" value={ingestion.location} />
          </div>
          <Json title="Metadata" value={ingestion.metadata ?? undefined} />
          {Array.isArray(ingestion.conflicts) && ingestion.conflicts.length > 0 && <Json title="Conflicts" value={ingestion.conflicts} />}
        </>
      )}
      <details>
        <summary>Raw responses and sent body</summary>
        <Json title="Webhook response" value={row.send?.body} />
        <Json title="Latest status response" value={row.status?.body} />
        <h4>Sent body ({row.body.length.toLocaleString()} characters)</h4>
        <pre>{row.body.length > 4000 ? `${row.body.slice(0, 4000)}… (truncated)` : row.body}</pre>
      </details>
    </div>
  );
}

export default function ResultsPanel({ rows, onRefresh, onClear }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  if (rows.length === 0) return <section className="card muted">Results appear here once something is sent.</section>;

  return (
    <section className="card">
      <div className="actions">
        <h2>Results</h2>
        <button className="link" onClick={() => rows.forEach((r) => r.phase !== "polling" && onRefresh(r))}>Refresh all</button>
        <button className="link" onClick={onClear}>Clear</button>
      </div>
      <p className="muted">
        Newest first. A settled status can still change when a later message with the same device and timestamp
        arrives (earliest-received wins), so use Refresh after sending duplicates or conflicts.
      </p>
      <table>
        <thead>
          <tr><th>Source</th><th>Profile</th><th>Webhook</th><th>Event</th><th>Status</th><th></th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Fragment key={row.id}>
              <tr className={open === row.id ? "open" : ""}>
                <td>{row.source}{row.faults.length > 0 && <div className="muted">{row.faults.join(", ")}</div>}</td>
                <td>{PROFILE_LABELS[row.profile]}</td>
                <td>{httpLabel(row.send?.httpStatus, row.send?.transportError)}</td>
                <td><code title={row.send?.ingestEventId ?? ""}>{row.send?.ingestEventId?.slice(0, 8) ?? "—"}</code></td>
                <td><span className={`badge ${row.status?.ingestion?.status ?? row.phase}`}>{statusText(row)}</span></td>
                <td className="nowrap">
                  <button className="link" onClick={() => setOpen(open === row.id ? null : row.id)}>{open === row.id ? "Hide" : "Details"}</button>
                  {row.send?.ingestEventId && row.phase !== "polling" && <button className="link" onClick={() => onRefresh(row)}>Refresh</button>}
                </td>
              </tr>
              {open === row.id && (
                <tr><td colSpan={6}><Detail row={row} /></td></tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </section>
  );
}
