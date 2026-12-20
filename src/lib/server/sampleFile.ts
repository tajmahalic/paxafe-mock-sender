import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";

import { parseSamples, type Sample } from "../samples";

export const SAMPLE_FILE = path.join(process.cwd(), "fixtures", "supplied", "sample-tive-payloads.json");

let cached: Sample[] | null = null;

/** The 13 supplied samples (read once; the fixture never changes at runtime). */
export function loadSamples(): Sample[] {
  cached ??= parseSamples(readFileSync(SAMPLE_FILE, "utf8"));
  return cached;
}
