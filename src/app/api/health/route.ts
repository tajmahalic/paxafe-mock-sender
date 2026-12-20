import { missingConfig, readConfig } from "@/lib/server/config";
import { json } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** Liveness for the host. Reports only whether the sender is configured, never values. */
export function GET(): Response {
  const configured = missingConfig(readConfig()).length === 0;
  return json({ ok: true, configured });
}
