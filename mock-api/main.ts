/** `npm run mock-api`: the mock Integration API on MOCK_API_PORT (default 8000). */
import { createMockApi, listen } from "./server";

function parseKeys(spec: string): Record<string, number> {
  const keys: Record<string, number> = {};
  for (const pair of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [key, account] = pair.split(":");
    if (!key || !Number.isInteger(Number(account))) throw new Error(`bad MOCK_API_KEYS entry: ${pair}`);
    keys[key] = Number(account);
  }
  return keys;
}

const keys = parseKeys(process.env.MOCK_API_KEYS ?? "pxk_mock_dev_account_478:478,pxk_mock_dev_account_999:999");
const port = Number(process.env.MOCK_API_PORT ?? 8000);
const url = await listen(
  createMockApi({ keys, processingDelayMs: Number(process.env.MOCK_API_DELAY_MS ?? 1500), databaseDown: process.env.MOCK_API_DB_DOWN === "1" }),
  port,
);
console.log(`mock Integration API on ${url} (accounts: ${[...new Set(Object.values(keys))].join(", ")})`);
