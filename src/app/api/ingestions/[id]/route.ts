import { isUuid } from "@/lib/contract";
import { isProfileId } from "@/lib/profiles";
import { getIngestion } from "@/lib/server/apiClient";
import { guard, json } from "@/lib/server/guard";
import { keyForProfile } from "@/lib/server/profiles";

export const dynamic = "force-dynamic";

/** Proxy GET /api/ingestions/{id} with the profile's key: `?profile=account-478`. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const allowed = guard(request, "status");
  if ("response" in allowed) return allowed.response;
  const { config } = allowed;

  const { id } = await context.params;
  const profile = new URL(request.url).searchParams.get("profile");
  if (!isUuid(id)) return json({ error: "bad_request", detail: "id must be a UUID" }, 400);
  if (!isProfileId(profile)) return json({ error: "bad_request", detail: "unknown profile" }, 400);

  const key = keyForProfile(profile, config);
  if (!key) return json({ error: "profile_not_configured", profile }, 503);

  return json(await getIngestion(config.apiUrl!, key, id));
}
