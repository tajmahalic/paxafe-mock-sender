import { describe, expect, it } from "vitest";

import { flattenErrors, isSettled, isUuid, parseAccepted, parseIngestion } from "@/lib/contract";

const ID = "3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a1b";

describe("contract parsing", () => {
  it("accepts a 202 body with a UUID event id", () => {
    expect(parseAccepted({ ingest_event_id: ID, status: "queued", status_url: `/api/ingestions/${ID}` })).toEqual({
      ingest_event_id: ID,
      status: "queued",
      status_url: `/api/ingestions/${ID}`,
    });
  });

  it.each([null, [], "x", {}, { ingest_event_id: "not-a-uuid" }, { ingest_event_id: `${ID}/../x` }])(
    "rejects a 202 body without a usable id: %j",
    (body) => expect(parseAccepted(body)).toBeNull(),
  );

  it("needs only a string status in a status body", () => {
    expect(parseIngestion({ status: "processed", extra: 1 })?.status).toBe("processed");
    expect(parseIngestion({ status: 3 })).toBeNull();
    expect(parseIngestion([])).toBeNull();
  });

  it("flattens errors grouped by part or given as a list", () => {
    expect(flattenErrors({ identity: [{ code: "missing" }], sensor: [], location: [{ code: "out_of_range" }] })).toEqual([
      { code: "missing", part: "identity" },
      { code: "out_of_range", part: "location" },
    ]);
    expect(flattenErrors([{ code: "x" }])).toEqual([{ code: "x" }]);
    expect(flattenErrors(undefined)).toEqual([]);
    expect(flattenErrors({ sensor: "nope" } as never)).toEqual([]);
  });

  it("treats only final statuses as settled", () => {
    for (const s of ["processed", "partial", "duplicate", "conflict", "rejected", "failed"]) expect(isSettled(s)).toBe(true);
    for (const s of ["received", "queued", "processing", null, undefined, "unknown"]) expect(isSettled(s)).toBe(false);
  });

  it("recognises UUIDs only", () => {
    expect(isUuid(ID)).toBe(true);
    expect(isUuid(ID.toUpperCase())).toBe(true);
    expect(isUuid(`${ID}x`)).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});
