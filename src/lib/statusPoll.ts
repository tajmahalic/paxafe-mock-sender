import type { StatusSnapshot } from "./poll";
import type { ProfileId } from "./profiles";
import type { StatusResult } from "./proxyTypes";

interface PollSnapshot extends StatusSnapshot {
  result?: StatusResult;
  senderError?: string;
}

/** What the sender's own route said, when it refused before reaching the API. */
export async function senderRefusal(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string; detail?: string } | null;
  if (response.status === 401) return "Session expired: reload and enter the passcode.";
  if (response.status === 429) return "Rate limited by the sender: wait a minute.";
  return [body?.error, body?.detail].filter(Boolean).join(": ") || `Sender error ${response.status}`;
}

function retryAfterMs(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

export async function fetchStatus(id: string, profile: ProfileId, signal: AbortSignal): Promise<PollSnapshot> {
  const response = await fetch(`/api/ingestions/${id}?profile=${profile}`, { signal, cache: "no-store" });
  if (response.status === 429) {
    return {
      status: null,
      senderError: "Polling rate-limited by the sender.",
      retryAfterMs: retryAfterMs(response.headers.get("retry-after")),
    };
  }
  if (!response.ok) {
    if (response.status >= 500) throw new Error(await senderRefusal(response));
    return { status: null, final: true, senderError: await senderRefusal(response) };
  }
  const result = (await response.json()) as StatusResult;
  const { httpStatus } = result;
  return {
    status: result.ingestion?.status ?? null,
    final: httpStatus !== null && httpStatus >= 400 && httpStatus < 500,
    result,
  };
}
