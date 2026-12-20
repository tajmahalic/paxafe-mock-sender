import "server-only";

/**
 * Server configuration from environment variables. Read on every call (not cached at
 * import) so tests and a restarted process see the current values. Nothing here may be
 * passed to a client component.
 */

export interface ServerConfig {
  apiUrl: string | null;
  keys: { account478: string | null; account999: string | null };
  demoPasscode: string | null;
  sessionSecret: string | null;
  limits: { sendsPerMinute: number; statusPerMinute: number; loginsPerMinute: number };
}

const blankToNull = (value: string | undefined) => (value && value.trim() !== "" ? value.trim() : null);

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** http(s) URL without a trailing slash, or null if unset/invalid. */
function apiUrl(value: string | undefined): string | null {
  const raw = blankToNull(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function readConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const secret = blankToNull(env.SESSION_SECRET);
  return {
    apiUrl: apiUrl(env.PAXAFE_API_URL),
    keys: {
      account478: blankToNull(env.PAXAFE_KEY_ACCOUNT_478),
      account999: blankToNull(env.PAXAFE_KEY_ACCOUNT_999),
    },
    demoPasscode: blankToNull(env.DEMO_PASSCODE),
    // A short secret makes the session cookie forgeable; treat it as unset.
    sessionSecret: secret && secret.length >= 32 ? secret : null,
    limits: {
      sendsPerMinute: positiveInt(env.RATE_LIMIT_SENDS_PER_MINUTE, 60),
      statusPerMinute: positiveInt(env.RATE_LIMIT_STATUS_PER_MINUTE, 600),
      loginsPerMinute: positiveInt(env.RATE_LIMIT_LOGINS_PER_MINUTE, 10),
    },
  };
}

/** What is missing for the sender to work, as env var names. Safe to show (no values). */
export function missingConfig(config: ServerConfig): string[] {
  const missing: string[] = [];
  if (!config.apiUrl) missing.push("PAXAFE_API_URL");
  if (!config.demoPasscode) missing.push("DEMO_PASSCODE");
  if (!config.sessionSecret) missing.push("SESSION_SECRET (at least 32 characters)");
  return missing;
}
