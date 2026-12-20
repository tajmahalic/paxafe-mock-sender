"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { pollUntilSettled } from "@/lib/poll";
import type { ProfileId } from "@/lib/profiles";
import type { SendResult, StatusResult } from "@/lib/proxyTypes";

export interface OutgoingMessage {
  source: string;
  faults: string[];
  body: string;
}

export type Phase = "sending" | "polling" | "settled" | "stopped" | "timeout" | "not-accepted" | "error";

export interface ResultRow {
  id: number;
  source: string;
  faults: string[];
  profile: ProfileId;
  body: string;
  phase: Phase;
  send?: SendResult;
  status?: StatusResult;
  /** A problem with the sender itself (session expired, rate limited), not the API. */
  senderError?: string;
  polls: number;
}

/** What the sender's own route said, when it refused before reaching the API. */
async function senderRefusal(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string; detail?: string } | null;
  if (response.status === 401) return "Session expired: reload and enter the passcode.";
  if (response.status === 429) return "Rate limited by the sender: wait a minute.";
  return [body?.error, body?.detail].filter(Boolean).join(": ") || `Sender error ${response.status}`;
}

async function fetchStatus(id: string, profile: ProfileId, signal: AbortSignal): Promise<StatusResult> {
  const response = await fetch(`/api/ingestions/${id}?profile=${profile}`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(await senderRefusal(response));
  return (await response.json()) as StatusResult;
}

/** 4xx from the API won't change by asking again (404 = unknown or another account's id). */
const isFinalHttp = (status: number | null) => status !== null && status >= 400 && status < 500;

export function useResults() {
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const abort = useRef(new AbortController());

  // Create the controller in the effect, not only at first render: StrictMode runs
  // cleanup once after mount, which would otherwise leave a permanently aborted signal.
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);

  const update = useCallback((id: number, patch: Partial<ResultRow> | ((row: ResultRow) => Partial<ResultRow>)) => {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...(typeof patch === "function" ? patch(row) : patch) } : row)),
    );
  }, []);

  const poll = useCallback(
    async (rowId: number, eventId: string, profile: ProfileId) => {
      const signal = abort.current.signal;
      const outcome = await pollUntilSettled(
        async () => {
          const status = await fetchStatus(eventId, profile, signal);
          return { status: status.ingestion?.status ?? null, final: isFinalHttp(status.httpStatus), result: status };
        },
        (snapshot) => update(rowId, (row) => ({ status: snapshot.result, polls: row.polls + 1 })),
        { signal },
      );
      const phase: Phase =
        outcome.kind === "settled" ? "settled" : outcome.kind === "timeout" ? "timeout" : "stopped";
      update(rowId, { phase });
    },
    [update],
  );

  /** Send in order, one at a time (order matters for duplicate/conflict demos); poll in parallel. */
  const sendAll = useCallback(
    async (messages: OutgoingMessage[], profile: ProfileId) => {
      setBusy(true);
      const signal = abort.current.signal;
      try {
        for (const message of messages) {
          if (signal.aborted) break;
          const id = nextId.current++;
          setRows((current) => [{ id, ...message, profile, phase: "sending", polls: 0 }, ...current]);
          let response: Response;
          try {
            response = await fetch("/api/send", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ profile, body: message.body }),
              signal,
            });
          } catch {
            update(id, { phase: "error", senderError: "Could not reach the sender." });
            break;
          }
          if (!response.ok) {
            update(id, { phase: "error", senderError: await senderRefusal(response) });
            break; // session or rate-limit problems affect the rest of the batch too
          }
          const send = (await response.json()) as SendResult;
          if (send.ingestEventId) {
            update(id, { send, phase: "polling" });
            void poll(id, send.ingestEventId, profile);
          } else {
            update(id, { send, phase: "not-accepted" });
          }
        }
      } finally {
        setBusy(false);
      }
    },
    [poll, update],
  );

  /** Re-read a settled row: reconciliation can still change its status (ARCHITECTURE §9). */
  const refresh = useCallback(
    async (row: ResultRow) => {
      const eventId = row.send?.ingestEventId;
      if (!eventId) return;
      try {
        const status = await fetchStatus(eventId, row.profile, abort.current.signal);
        update(row.id, (r) => ({ status, polls: r.polls + 1, senderError: undefined }));
      } catch (error) {
        update(row.id, { senderError: (error as Error).message });
      }
    },
    [update],
  );

  const clear = useCallback(() => {
    abort.current.abort();
    abort.current = new AbortController();
    setRows([]);
  }, []);

  return { rows, busy, sendAll, refresh, clear };
}
