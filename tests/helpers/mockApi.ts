import type { Server } from "node:http";

import { createMockApi, listen, type MockApiOptions } from "../../mock-api/server";

export const KEY_478 = "pxk_test_key_account_478_0123456789abcdef";
export const KEY_999 = "pxk_test_key_account_999_0123456789abcdef";

export async function startMockApi(options: Partial<MockApiOptions> = {}): Promise<{ url: string; close: () => Promise<void>; server: Server }> {
  const server = createMockApi({ keys: { [KEY_478]: 478, [KEY_999]: 999 }, processingDelayMs: 0, ...options });
  const url = await listen(server);
  return { url, server, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
