import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Demo passcode gate (ADR-022). A correct passcode earns an HttpOnly cookie
 * `<expiry ms>.<HMAC-SHA256(secret, "sender-session:" + expiry)>`. Stateless, so it
 * survives restarts and needs no store; rotating SESSION_SECRET logs everyone out.
 */

export const SESSION_COOKIE = "sender_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function sign(secret: string, expiry: number): string {
  return createHmac("sha256", secret).update(`sender-session:${expiry}`).digest("base64url");
}

/** Constant-time comparison of two strings of any length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function createSessionToken(secret: string, now = Date.now()): string {
  const expiry = now + SESSION_TTL_MS;
  return `${expiry}.${sign(secret, expiry)}`;
}

export function verifySessionToken(token: string | undefined, secret: string, now = Date.now()): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const expiryText = token.slice(0, dot);
  if (!/^[0-9]{1,16}$/.test(expiryText)) return false;
  const expiry = Number(expiryText);
  if (expiry <= now) return false;
  return safeEqual(token.slice(dot + 1), sign(secret, expiry));
}
