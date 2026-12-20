import "server-only";

import { missingConfig, readConfig, type ServerConfig } from "./config";
import { RateLimiter, clientKey } from "./rateLimit";
import { SESSION_COOKIE, verifySessionToken } from "./session";

/**
 * Checks shared by the sender's route handlers: configured, signed in, under the rate
 * limit. Each returns a Response to send instead, or null to carry on.
 */

export type Bucket = "send" | "status" | "login";

const limiters = new Map<Bucket, RateLimiter>();

function limiterFor(bucket: Bucket, config: ServerConfig): RateLimiter {
  let limiter = limiters.get(bucket);
  if (!limiter) {
    const { sendsPerMinute, statusPerMinute, loginsPerMinute } = config.limits;
    const limit = bucket === "send" ? sendsPerMinute : bucket === "status" ? statusPerMinute : loginsPerMinute;
    limiter = new RateLimiter(limit);
    limiters.set(bucket, limiter);
  }
  return limiter;
}

/** For tests: forget all rate-limit windows (limits are re-read from env). */
export function resetRateLimits(): void {
  limiters.clear();
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export function rateLimited(request: Request, bucket: Bucket, config: ServerConfig): Response | null {
  const waitMs = limiterFor(bucket, config).hit(clientKey(request.headers));
  if (waitMs === 0) return null;
  return json({ error: "rate_limited" }, 429, { "retry-after": String(Math.ceil(waitMs / 1000)) });
}

/** Configured + valid session + under the bucket's limit. Returns the config when allowed. */
export function guard(request: Request, bucket: Bucket): { config: ServerConfig } | { response: Response } {
  const config = readConfig();
  const missing = missingConfig(config);
  if (missing.length > 0) return { response: json({ error: "not_configured", missing }, 503) };
  if (!verifySessionToken(readCookie(request, SESSION_COOKIE), config.sessionSecret!)) {
    return { response: json({ error: "session_required" }, 401) };
  }
  const limited = rateLimited(request, bucket, config);
  if (limited) return { response: limited };
  return { config };
}
