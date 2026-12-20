import "server-only";

import type { ProfileId } from "../profiles";
import type { ServerConfig } from "./config";

/**
 * A well-formed key that no account has, so the API must answer 401. It is not a
 * secret: it is the point of the "invalid key" profile.
 */
export const INVALID_DEMO_KEY = "pxk_invalid_demo_key_that_matches_no_account_000000";

/** The key for a profile, or null when that profile isn't configured on this server. */
export function keyForProfile(profile: ProfileId, config: ServerConfig): string | null {
  switch (profile) {
    case "account-478":
      return config.keys.account478;
    case "account-999":
      return config.keys.account999;
    case "invalid-key":
      return INVALID_DEMO_KEY;
  }
}

/** Which profiles can be used, for the UI. Says nothing about the keys themselves. */
export function availableProfiles(config: ServerConfig): Record<ProfileId, boolean> {
  return {
    "account-478": config.keys.account478 !== null,
    "account-999": config.keys.account999 !== null,
    "invalid-key": true,
  };
}
