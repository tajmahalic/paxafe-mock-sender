/**
 * Account profiles the browser can choose from (ADR-022). The browser only ever sees
 * these ids and labels; the keys behind them stay on the server (`server/profiles.ts`).
 */

export const PROFILE_IDS = ["account-478", "account-999", "invalid-key"] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

export const PROFILE_LABELS: Record<ProfileId, string> = {
  "account-478": "Account 478",
  "account-999": "Account 999",
  "invalid-key": "Invalid key (expect 401)",
};

export function isProfileId(value: unknown): value is ProfileId {
  return typeof value === "string" && (PROFILE_IDS as readonly string[]).includes(value);
}
