import { isProfileId } from "@/lib/profiles";
import { sendWebhook } from "@/lib/server/apiClient";
import { guard, json } from "@/lib/server/guard";
import { keyForProfile } from "@/lib/server/profiles";
import { readJsonObject } from "@/lib/server/requestBody";

export const dynamic = "force-dynamic";

/**
 * Largest body the sender forwards. Above the API's 64 KiB limit on purpose, so the
 * "oversized" fault reaches the API and shows its 413.
 */
export const MAX_FORWARD_CHARS = 256 * 1024;

/** Forward one payload to the webhook with the chosen profile's key. */
export async function POST(request: Request): Promise<Response> {
  const allowed = guard(request, "send");
  if ("response" in allowed) return allowed.response;
  const { config } = allowed;

  const input = await readJsonObject(request, MAX_FORWARD_CHARS + 1024);
  if (!input) return json({ error: "bad_request", detail: "expected a JSON object" }, 400);
  if (!isProfileId(input.profile)) return json({ error: "bad_request", detail: "unknown profile" }, 400);
  if (typeof input.body !== "string" || input.body.length > MAX_FORWARD_CHARS) {
    return json({ error: "bad_request", detail: `body must be a string of at most ${MAX_FORWARD_CHARS} characters` }, 400);
  }

  const key = keyForProfile(input.profile, config);
  if (!key) return json({ error: "profile_not_configured", profile: input.profile }, 503);

  return json(await sendWebhook(config.apiUrl!, key, input.body));
}
