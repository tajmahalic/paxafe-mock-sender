"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { pollUntilSettled } from "@/lib/poll";
import { fetchStatus, senderRefusal } from "@/lib/statusPoll";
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
        (requestSignal) => fetchStatus(eventId, profile, requestSignal),
        (snapshot) => update(rowId, (row) => ({
          status: snapshot.result ?? row.status,
          polls: row.polls + 1,
          senderError: snapshot.senderError,
        })),
        { signal },
      );
      const phase: Phase =
        outcome.kind === "settled" ? "settled" : outcome.kind === "timeout" ? "timeout" : "stopped";
      update(rowId, { phase, polls: outcome.polls });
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

  /** Re-read a settled row: reconciliation can still change its status (docs/api-contract.md). */
  const refresh = useCallback(
    async (row: ResultRow) => {
      const eventId = row.send?.ingestEventId;
      if (!eventId) return;
      try {
        const snapshot = await fetchStatus(eventId, row.profile, abort.current.signal);
        update(row.id, (r) => ({ status: snapshot.result ?? r.status, polls: r.polls + 1, senderError: snapshot.senderError }));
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
