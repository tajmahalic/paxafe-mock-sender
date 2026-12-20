import { missingConfig, readConfig } from "@/lib/server/config";
import { json, rateLimited } from "@/lib/server/guard";
import { readJsonObject } from "@/lib/server/requestBody";
import { SESSION_COOKIE, SESSION_TTL_MS, createSessionToken, safeEqual } from "@/lib/server/session";

export const dynamic = "force-dynamic";

function cookie(request: Request, value: string, maxAgeSeconds: number): string {
  const https =
    new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  return [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`,
    ...(https ? ["Secure"] : []),
  ].join("; ");
}

/** Sign in with the demo passcode. */
export async function POST(request: Request): Promise<Response> {
  const config = readConfig();
  const missing = missingConfig(config);
  if (missing.length > 0) return json({ error: "not_configured", missing }, 503);
  const limited = rateLimited(request, "login", config);
  if (limited) return limited;

  const body = await readJsonObject(request, 1024);
  const passcode = typeof body?.passcode === "string" ? body.passcode : "";
  if (!safeEqual(passcode, config.demoPasscode!)) return json({ error: "wrong_passcode" }, 401);

  const token = createSessionToken(config.sessionSecret!);
  return json({ ok: true }, 200, { "set-cookie": cookie(request, token, SESSION_TTL_MS / 1000) });
}

/** Sign out. */
export async function DELETE(request: Request): Promise<Response> {
  return json({ ok: true }, 200, { "set-cookie": cookie(request, "", 0) });
}
