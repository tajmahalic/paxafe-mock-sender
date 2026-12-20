import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { extractPayloadTexts, parseSamples } from "@/lib/samples";

import { SUPPLIED } from "./helpers/paths";

const fileText = readFileSync(path.join(SUPPLIED, "sample-tive-payloads.json"), "utf8");
const parsed = JSON.parse(fileText) as { payloads: Array<{ name: string; payload: unknown }> };

describe("sample mode", () => {
  const samples = parseSamples(fileText);

  it("has all 13 supplied samples, numbered from 1, in file order", () => {
    expect(samples).toHaveLength(13);
    expect(samples.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(samples.map((s) => s.name)).toEqual(parsed.payloads.map((p) => p.name));
  });

  it("sends each payload as its exact original text", () => {
    for (const [i, sample] of samples.entries()) {
      expect(fileText.includes(sample.text)).toBe(true);
      expect(JSON.parse(sample.text)).toEqual(parsed.payloads[i]!.payload);
    }
  });

  it("keeps number text that JSON.stringify would rewrite", () => {
    // e.g. "-0.250" in the file; a parse/stringify round trip would send "-0.25".
    const all = samples.map((s) => s.text).join("\n");
    expect(all).toContain("-0.250");
    const roundTripped = samples.map((s) => JSON.stringify(JSON.parse(s.text))).join("\n");
    expect(roundTripped).not.toContain("-0.250");
  });

  it("keeps sample #8's numeric strings as strings", () => {
    const eight = JSON.parse(samples[7]!.text) as { Temperature: { Celsius: unknown } };
    expect(typeof eight.Temperature.Celsius).toBe("string");
  });
});

describe("extractPayloadTexts", () => {
  it("ignores \"payload\" inside strings and handles escapes and braces in strings", () => {
    const text = String.raw`{"note": "a \"payload\": {not this}", "payloads": [
      {"name": "x", "payload": {"a": "}{\"", "b": [1, {"c": 2}]}},
      {"kind": "payload", "other": {"payload" : {"d": -0.10}}}
    ]}`;
    expect(extractPayloadTexts(text)).toEqual([String.raw`{"a": "}{\"", "b": [1, {"c": 2}]}`, `{"d": -0.10}`]);
  });

  it("refuses a payload that isn't an object", () => {
    expect(() => extractPayloadTexts(`{"payload": [1]}`)).toThrow(/not an object/);
  });

  it("refuses a file whose slices don't match its payload count", () => {
    expect(() => parseSamples(`{"payloads": [{"name": "a", "description": "", "payload": {}}], "x": {"payload": {}}}`)).toThrow(
      /2 payload texts but 1/,
    );
  });
});
