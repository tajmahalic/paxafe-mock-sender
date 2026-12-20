import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { SUPPLIED } from "./helpers/paths";

/** The supplied files are copied byte-identical; SHA256SUMS records the originals' hashes. */
describe("supplied fixtures", () => {
  const lines = readFileSync(path.join(SUPPLIED, "SHA256SUMS"), "utf8").trim().split("\n");

  it("lists the sample payloads and the Tive schema", () => {
    expect(lines.map((l) => l.split(/\s+/)[1]).sort()).toEqual(["sample-tive-payloads.json", "tive-incoming-schema.json"]);
  });

  it.each(lines)("matches its checksum: %s", (line) => {
    const [expected, name] = line.split(/\s+/);
    const actual = createHash("sha256").update(readFileSync(path.join(SUPPLIED, name!))).digest("hex");
    expect(actual).toBe(expected);
  });
});
