import { readFileSync } from "node:fs";
import path from "node:path";

import Ajv from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

import { API_MAX_BODY_BYTES } from "@/lib/contract";
import { FAULT_KINDS, defaultConfig, generate, validateConfig, type FaultKind, type GenerateConfig } from "@/lib/generate/generate";
import { createRng } from "@/lib/generate/prng";
import { ROUTE_PRESETS, positionAt } from "@/lib/generate/route";

import { SUPPLIED } from "./helpers/paths";

const schema = JSON.parse(readFileSync(path.join(SUPPLIED, "tive-incoming-schema.json"), "utf8")) as object;
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validateTive = ajv.compile(schema);

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const base = (patch: Partial<GenerateConfig> = {}): GenerateConfig => ({ ...defaultConfig(NOW), ...patch });
type Payload = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const parse = (body: string) => JSON.parse(body) as Payload;
const withFault = (kind: FaultKind, patch: Partial<GenerateConfig> = {}) => generate(base({ count: 6, faults: { [kind]: 1 }, ...patch }));

describe("generate: clean route", () => {
  const messages = generate(base({ count: 20 }));
  const payloads = messages.map((m) => parse(m.body));

  it("is deterministic for a seed and changes with the seed", () => {
    expect(generate(base({ count: 20 }))).toEqual(messages);
    expect(generate(base({ count: 20, seed: 7 }))).not.toEqual(messages);
  });

  it("produces payloads valid against the supplied Tive schema", () => {
    for (const payload of payloads) {
      expect(validateTive(payload), JSON.stringify(validateTive.errors)).toBe(true);
    }
  });

  it("spaces readings by the interval in milliseconds, with matching UTC text", () => {
    const times = payloads.map((p) => p.EntryTimeEpoch as number);
    expect(times.every((t, i) => i === 0 || t - times[i - 1]! === 15 * 60_000)).toBe(true);
    for (const p of payloads) expect(Date.parse(p.EntryTimeUtc)).toBe(p.EntryTimeEpoch);
    expect(times[0]! % 1000).toBe(0);
  });

  it("starts at the route origin and ends at the destination", () => {
    const { from, to } = ROUTE_PRESETS["pharr-bronx"]!;
    expect([payloads[0]!.Location.Latitude, payloads[0]!.Location.Longitude]).toEqual([from.lat, from.lon]);
    expect([payloads.at(-1)!.Location.Latitude, payloads.at(-1)!.Location.Longitude]).toEqual([to.lat, to.lon]);
    expect(payloads[0]!.Location.FormattedAddress).toBe(from.address);
  });

  it("keeps identity fields from the config and AccountId when set", () => {
    for (const p of payloads) {
      expect(p.DeviceId).toBe("866088073468499");
      expect(p.DeviceName).toBe("G900001");
      expect(p.AccountId).toBe(478);
    }
    expect(messages.map((m) => m.seq)).toEqual(messages.map((_, i) => i + 1));
    expect(messages.every((m) => m.faults.length === 0)).toBe(true);
  });

  it("leaves AccountId out when the config has none", () => {
    for (const m of generate(base({ accountId: null }))) expect("AccountId" in parse(m.body)).toBe(false);
  });

  it("creates distinct natural keys when there are no faults", () => {
    expect(new Set(payloads.map((p) => `${p.DeviceId}|${p.EntryTimeEpoch}`)).size).toBe(payloads.length);
  });
});

describe("generate: faults", () => {
  it("numeric_strings sends Temperature.Celsius and Cellular.Dbm as strings", () => {
    for (const m of withFault("numeric_strings")) {
      const p = parse(m.body);
      expect(typeof p.Temperature.Celsius).toBe("string");
      expect(Number(p.Temperature.Celsius)).not.toBeNaN();
      expect(typeof p.Cellular.Dbm).toBe("string");
    }
  });

  it("epoch_seconds sends whole seconds", () => {
    const clean = generate(base({ count: 6 })).map((m) => parse(m.body));
    withFault("epoch_seconds").forEach((m, i) => expect(parse(m.body).EntryTimeEpoch * 1000).toBe(clean[i]!.EntryTimeEpoch));
  });

  it("utc_mismatch puts EntryTimeUtc 5 hours behind the epoch", () => {
    for (const m of withFault("utc_mismatch")) {
      const p = parse(m.body);
      expect(p.EntryTimeEpoch - Date.parse(p.EntryTimeUtc)).toBe(5 * 3600 * 1000);
    }
  });

  it("probe_fault uses a known fault code", () => {
    for (const m of withFault("probe_fault")) expect([327.67, -32768]).toContain(parse(m.body).ProbeTemperature.Celsius);
  });

  it.each([
    ["latitude_out_of_range", (p: Payload) => expect(p.Location.Latitude).toBe(95)],
    ["longitude_out_of_range", (p: Payload) => expect(p.Location.Longitude).toBe(-200)],
    ["missing_location", (p: Payload) => expect("Location" in p).toBe(false)],
    ["missing_temperature", (p: Payload) => expect("Temperature" in p).toBe(false)],
    ["missing_device_id", (p: Payload) => expect("DeviceId" in p).toBe(false)],
    ["account_mismatch", (p: Payload) => expect(p.AccountId).toBe(1)],
  ] as const)("%s changes the payload and makes it schema-invalid or mismatched", (kind, check) => {
    const messages = withFault(kind);
    for (const m of messages) {
      expect(m.faults).toEqual([kind]);
      check(parse(m.body));
    }
  });

  it("duplicate sends the same bytes again right after the original", () => {
    const messages = withFault("duplicate", { count: 3 });
    expect(messages).toHaveLength(6);
    for (let i = 0; i < 6; i += 2) {
      expect(messages[i + 1]!.body).toBe(messages[i]!.body);
      expect(messages[i + 1]!.faults).toContain("duplicate");
    }
  });

  it("conflict sends the same device and timestamp with a different temperature", () => {
    const messages = withFault("conflict", { count: 3 });
    expect(messages).toHaveLength(6);
    for (let i = 0; i < 6; i += 2) {
      const [a, b] = [parse(messages[i]!.body), parse(messages[i + 1]!.body)];
      expect([b.DeviceId, b.EntryTimeEpoch]).toEqual([a.DeviceId, a.EntryTimeEpoch]);
      expect(b.Temperature.Celsius).toBeCloseTo(a.Temperature.Celsius + 1.5, 9);
      expect(validateTive(b)).toBe(true);
    }
  });

  it("invalid_json produces a body that does not parse", () => {
    for (const m of withFault("invalid_json")) expect(() => JSON.parse(m.body)).toThrow();
  });

  it("oversized produces valid JSON larger than the API limit", () => {
    for (const m of withFault("oversized", { count: 2 })) {
      expect(new TextEncoder().encode(m.body).length).toBeGreaterThan(API_MAX_BODY_BYTES);
      expect(() => JSON.parse(m.body)).not.toThrow();
    }
  });

  it("applies a fault to roughly its share of readings", () => {
    const messages = generate(base({ count: 400, faults: { probe_fault: 0.25 } }));
    const hits = messages.filter((m) => m.faults.includes("probe_fault")).length;
    expect(hits).toBeGreaterThan(70);
    expect(hits).toBeLessThan(130);
  });

  it("shuffle sends the same messages in another order", () => {
    const ordered = generate(base({ count: 12 }));
    const shuffled = generate(base({ count: 12, shuffle: true }));
    expect(shuffled.map((m) => m.body)).not.toEqual(ordered.map((m) => m.body));
    expect([...shuffled.map((m) => m.body)].sort()).toEqual([...ordered.map((m) => m.body)].sort());
    expect(shuffled.map((m) => m.seq)).toEqual(ordered.map((m) => m.seq));
  });

  it("every fault kind is covered by a test above", () => {
    expect([...FAULT_KINDS].sort()).toEqual(
      [
        "numeric_strings", "epoch_seconds", "utc_mismatch", "probe_fault", "latitude_out_of_range", "longitude_out_of_range",
        "missing_location", "missing_temperature", "missing_device_id", "account_mismatch", "duplicate", "conflict",
        "invalid_json", "oversized",
      ].sort(),
    );
  });
});

describe("generate: config validation", () => {
  it.each<[string, Partial<GenerateConfig>, RegExp]>([
    ["count 0", { count: 0 }, /count/],
    ["count too high", { count: 501 }, /count/],
    ["interval 0", { intervalMinutes: 0 }, /interval/],
    ["short IMEI", { device: { imei: "123", name: "x" } }, /IMEI/],
    ["blank name", { device: { imei: "866088073468499", name: " " } }, /name/],
    ["fractional account", { accountId: 4.5 }, /AccountId/],
    ["probability > 1", { faults: { duplicate: 2 } }, /probability/],
    ["negative jitter", { temperature: { baseC: 5, jitterC: -1 } }, /jitter/],
    ["bad route point", { route: { from: { label: "x", lat: 91, lon: 0, address: "" }, to: ROUTE_PRESETS["sf-richmond"]!.to } }, /route point/],
  ])("rejects %s", (_, patch, message) => {
    expect(validateConfig(base(patch)).join("; ")).toMatch(message);
    expect(() => generate(base(patch))).toThrow(message);
  });

  it("accepts the default config", () => {
    expect(validateConfig(base())).toEqual([]);
  });
});

describe("prng and route helpers", () => {
  it("prng is reproducible and in [0, 1)", () => {
    const a = createRng(1);
    const b = createRng(1);
    for (let i = 0; i < 1000; i += 1) {
      const x = a();
      expect(x).toBe(b());
      expect(x >= 0 && x < 1).toBe(true);
    }
  });

  it("positionAt interpolates linearly and handles a single reading", () => {
    const route = ROUTE_PRESETS["sf-richmond"]!;
    expect(positionAt(route, 0, 1)).toEqual({ lat: route.from.lat, lon: route.from.lon });
    const mid = positionAt(route, 1, 3);
    expect(mid.lat).toBeCloseTo((route.from.lat + route.to.lat) / 2, 9);
  });
});
