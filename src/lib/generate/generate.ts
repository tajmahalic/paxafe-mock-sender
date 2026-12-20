/**
 * Generate mode: a device travelling a route, one Tive payload per reading, with
 * configurable fault injection.
 *
 * Pure and deterministic: the same config (including `seed`) always produces the same
 * bodies, so a batch that showed a problem can be reproduced. No Node or browser APIs,
 * so it runs in the page and in tests.
 *
 * Expected API outcomes for each fault are described for the demo only; the sender does
 * not implement or check the API's rules (they live in the integration repo).
 */

import { API_MAX_BODY_BYTES } from "../contract";
import { between, createRng, intBetween, type Rng } from "./prng";
import { positionAt, ROUTE_PRESETS, type Route } from "./route";

export const FAULTS = {
  numeric_strings: {
    label: "Numeric strings",
    description: "Temperature.Celsius and Cellular.Dbm sent as strings (like sample #8).",
  },
  epoch_seconds: {
    label: "Epoch in seconds",
    description: "EntryTimeEpoch in seconds instead of milliseconds (like sample #6).",
  },
  utc_mismatch: {
    label: "UTC mismatch",
    description: "EntryTimeUtc 5 hours behind EntryTimeEpoch (like sample #12).",
  },
  probe_fault: {
    label: "Probe fault code",
    description: "ProbeTemperature.Celsius is a sensor fault code: 327.67 or -32768 (like #4, #7).",
  },
  latitude_out_of_range: {
    label: "Latitude out of range",
    description: "Location.Latitude = 95 (like sample #2): the location part is invalid.",
  },
  longitude_out_of_range: {
    label: "Longitude out of range",
    description: "Location.Longitude = -200 (like sample #9): the location part is invalid.",
  },
  missing_location: {
    label: "Missing Location",
    description: "No Location section: the location part is invalid.",
  },
  missing_temperature: {
    label: "Missing Temperature",
    description: "No Temperature section: the sensor part is invalid.",
  },
  missing_device_id: {
    label: "Missing DeviceId",
    description: "No DeviceId (like #5, #13): identity fails and the event is rejected.",
  },
  account_mismatch: {
    label: "Account mismatch",
    description: "AccountId = 1, which matches no profile: rejected as account_mismatch.",
  },
  duplicate: {
    label: "Duplicate",
    description: "The reading is sent a second time, byte for byte.",
  },
  conflict: {
    label: "Conflict",
    description: "A second message with the same device and timestamp but a different temperature.",
  },
  invalid_json: {
    label: "Invalid JSON",
    description: "The body is truncated so it no longer parses: the API answers 400.",
  },
  oversized: {
    label: "Oversized body",
    description: `A padding field pushes the body past ${API_MAX_BODY_BYTES / 1024} KiB: the API answers 413.`,
  },
} as const;

export type FaultKind = keyof typeof FAULTS;
export const FAULT_KINDS = Object.keys(FAULTS) as FaultKind[];

export interface GenerateConfig {
  seed: number;
  count: number;
  intervalMinutes: number;
  startEpochMs: number;
  device: { imei: string; name: string };
  /** Sent as AccountId; null leaves the field out (the API then uses the key's account). */
  accountId: number | null;
  shipment: { id: string; publicId: string; carrier: string };
  route: Route;
  temperature: { baseC: number; jitterC: number };
  /** Probability per reading, 0..1, for each fault. */
  faults: Partial<Record<FaultKind, number>>;
  /** Send in a random (seeded) order instead of time order. */
  shuffle: boolean;
}

export interface GeneratedMessage {
  /** Send order, 1-based. */
  seq: number;
  /** Reading number along the route, 1-based. */
  reading: number;
  label: string;
  body: string;
  faults: FaultKind[];
}

export const LIMITS = { maxCount: 500, maxIntervalMinutes: 24 * 60 } as const;

/** Problems with a config, as messages; empty when it can be generated. */
export function validateConfig(config: GenerateConfig): string[] {
  const problems: string[] = [];
  const { count, intervalMinutes, startEpochMs, device, temperature, faults } = config;
  if (!Number.isInteger(count) || count < 1 || count > LIMITS.maxCount) {
    problems.push(`count must be a whole number from 1 to ${LIMITS.maxCount}`);
  }
  if (!(intervalMinutes > 0 && intervalMinutes <= LIMITS.maxIntervalMinutes)) {
    problems.push(`interval must be above 0 and at most ${LIMITS.maxIntervalMinutes} minutes`);
  }
  if (!Number.isInteger(startEpochMs) || startEpochMs < 0) {
    problems.push("start time must be a non-negative whole number of milliseconds");
  }
  if (!Number.isInteger(config.seed)) problems.push("seed must be a whole number");
  if (!/^[0-9]{15}$/.test(device.imei)) problems.push("device IMEI (DeviceId) must be 15 digits");
  if (device.name.trim() === "") problems.push("device name is required");
  if (config.accountId !== null && !Number.isInteger(config.accountId)) {
    problems.push("AccountId must be a whole number or empty");
  }
  if (!Number.isFinite(temperature.baseC) || !Number.isFinite(temperature.jitterC) || temperature.jitterC < 0) {
    problems.push("temperature base and jitter must be numbers (jitter ≥ 0)");
  }
  for (const [kind, p] of Object.entries(faults)) {
    if (!(kind in FAULTS)) problems.push(`unknown fault ${kind}`);
    else if (typeof p !== "number" || !(p >= 0 && p <= 1)) problems.push(`${kind} probability must be 0..1`);
  }
  for (const place of [config.route.from, config.route.to]) {
    if (!(Math.abs(place.lat) <= 90 && Math.abs(place.lon) <= 180)) {
      problems.push(`route point ${place.label} is not a valid coordinate`);
    }
  }
  return problems;
}

type Payload = Record<string, unknown>;

const round = (value: number, places: number) => Number(value.toFixed(places));
/** Tive temperatures and accelerations look like binary fractions (10.078125, -0.5625). */
const quantize = (value: number, step: number) => Math.round(value / step) * step;
const isoSeconds = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function signalStrength(dbm: number): string {
  if (dbm >= -70) return "Good";
  if (dbm >= -85) return "Fair";
  return "Poor";
}

/** One clean reading, shaped like supplied sample #1 (same key order). */
function buildReading(config: GenerateConfig, rng: Rng, index: number, timestampMs: number): Payload {
  const { route, count } = config;
  const atEndpoint = index === 0 || index === count - 1;
  const pos = positionAt(route, index, count);
  const lat = round(pos.lat + (atEndpoint ? 0 : between(rng, -0.01, 0.01)), 6);
  const lon = round(pos.lon + (atEndpoint ? 0 : between(rng, -0.01, 0.01)), 6);

  const roll = rng();
  const method = roll < 0.6 ? "gps" : roll < 0.9 ? "wifi" : "cell";
  const meters =
    method === "gps" ? intBetween(rng, 3, 10) : method === "wifi" ? intBetween(rng, 15, 45) : intBetween(rng, 300, 900);

  const celsius = quantize(config.temperature.baseC + between(rng, -1, 1) * config.temperature.jitterC, 1 / 64);
  const probe = quantize(celsius + between(rng, -0.3, 0.3), 1 / 16);
  const x = quantize(between(rng, -0.1, 0.1), 1 / 64);
  const y = quantize(between(rng, -0.1, 0.1), 1 / 64);
  const z = quantize(between(rng, 0.97, 1.02), 1 / 64);
  const dbm = intBetween(rng, -110, -60);
  const lux = rng() < 0.9 ? 0 : round(between(rng, 0, 200), 1);
  const address = index === 0 ? route.from.address : index === count - 1 ? route.to.address : null;

  const payload: Payload = {
    EntityName: config.device.name,
    EntryTimeEpoch: timestampMs,
    EntryTimeUtc: isoSeconds(timestampMs),
    Cellular: { SignalStrength: signalStrength(dbm), Dbm: dbm },
    Temperature: { Celsius: celsius, Fahrenheit: round((celsius * 9) / 5 + 32, 6) },
    ProbeTemperature: { Celsius: probe, Fahrenheit: round((probe * 9) / 5 + 32, 6) },
    Humidity: { Percentage: round(between(rng, 30, 60), 1) },
    Accelerometer: { G: Math.sqrt(x * x + y * y + z * z), X: x, Y: y, Z: z },
    Light: { Lux: lux },
    Battery: { Percentage: Math.max(5, 100 - Math.floor(index / 2)), Estimation: "Days", IsCharging: false },
    Shipment: {
      Id: config.shipment.id,
      Description: null,
      DeviceId: config.device.imei,
      ShipFrom: { Latitude: route.from.lat, Longitude: route.from.lon, FormattedAddress: route.from.address },
      ShipTo: { Latitude: route.to.lat, Longitude: route.to.lon, FormattedAddress: route.to.address },
      Carrier: config.shipment.carrier,
    },
    AccountId: config.accountId,
    DeviceId: config.device.imei,
    DeviceName: config.device.name,
    ShipmentId: config.shipment.id,
    PublicShipmentId: config.shipment.publicId,
    Location: {
      Latitude: lat,
      Longitude: lon,
      FormattedAddress: address,
      LocationMethod: method,
      Accuracy: { Meters: meters, Kilometers: meters / 1000, Miles: round(meters / 1609.344, 9) },
      GeolocationSourceName: method === "gps" ? "gps" : "skyhook",
      CellTowerUsedCount: method === "gps" ? 0 : 1,
      WifiAccessPointUsedCount: method === "wifi" ? intBetween(rng, 3, 8) : 0,
    },
  };
  if (config.accountId === null) delete payload.AccountId;
  return payload;
}

const section = (payload: Payload, key: string) => payload[key] as Record<string, unknown>;

/** Content faults change the payload; they are applied in FAULT_KINDS order. */
function applyContentFault(kind: FaultKind, payload: Payload, rng: Rng, timestampMs: number): void {
  switch (kind) {
    case "numeric_strings":
      section(payload, "Temperature").Celsius = String(section(payload, "Temperature").Celsius);
      section(payload, "Cellular").Dbm = String(section(payload, "Cellular").Dbm);
      break;
    case "epoch_seconds":
      payload.EntryTimeEpoch = Math.floor(timestampMs / 1000);
      break;
    case "utc_mismatch":
      payload.EntryTimeUtc = isoSeconds(timestampMs - 5 * 3600 * 1000);
      break;
    case "probe_fault":
      payload.ProbeTemperature = rng() < 0.5 ? { Celsius: 327.67, Fahrenheit: 621.806 } : { Celsius: -32768, Fahrenheit: -58950.4 };
      break;
    case "latitude_out_of_range":
      if (payload.Location) section(payload, "Location").Latitude = 95.0;
      break;
    case "longitude_out_of_range":
      if (payload.Location) section(payload, "Location").Longitude = -200.0;
      break;
    case "missing_location":
      delete payload.Location;
      break;
    case "missing_temperature":
      delete payload.Temperature;
      break;
    case "missing_device_id":
      delete payload.DeviceId;
      break;
    case "account_mismatch":
      payload.AccountId = 1;
      break;
    default:
      break;
  }
}

const SEQUENCE_FAULTS: ReadonlySet<FaultKind> = new Set(["duplicate", "conflict"]);
const HTTP_FAULTS: ReadonlySet<FaultKind> = new Set(["invalid_json", "oversized"]);

/** Generate the batch. Throws if the config is invalid (see `validateConfig`). */
export function generate(config: GenerateConfig): GeneratedMessage[] {
  const problems = validateConfig(config);
  if (problems.length > 0) throw new Error(problems.join("; "));

  const rng = createRng(config.seed);
  const start = Math.floor(config.startEpochMs / 1000) * 1000; // whole seconds, so epoch_seconds is exact
  const intervalMs = Math.max(1000, Math.round((config.intervalMinutes * 60_000) / 1000) * 1000);
  const out: Omit<GeneratedMessage, "seq">[] = [];

  for (let i = 0; i < config.count; i += 1) {
    const timestampMs = start + i * intervalMs;
    const payload = buildReading(config, rng, i, timestampMs);
    const chosen = FAULT_KINDS.filter((kind) => rng() < (config.faults[kind] ?? 0));
    for (const kind of chosen) applyContentFault(kind, payload, rng, timestampMs);

    const reading = i + 1;
    const contentFaults = chosen.filter((k) => !SEQUENCE_FAULTS.has(k) && !HTTP_FAULTS.has(k));
    let body = JSON.stringify(payload);
    if (chosen.includes("oversized")) {
      body = JSON.stringify({ ...payload, Padding: "x".repeat(API_MAX_BODY_BYTES) });
    }
    if (chosen.includes("invalid_json")) body = body.slice(0, Math.max(1, body.length - 10));
    const bodyFaults = chosen.filter((k) => !SEQUENCE_FAULTS.has(k));
    out.push({ reading, label: `R${reading}`, body, faults: bodyFaults });

    if (chosen.includes("duplicate")) {
      out.push({ reading, label: `R${reading} duplicate`, body, faults: [...bodyFaults, "duplicate"] });
    }
    if (chosen.includes("conflict")) {
      const changed = structuredClone(payload);
      const temp = (changed.Temperature ?? { Celsius: config.temperature.baseC }) as Record<string, unknown>;
      const celsius = Number(temp.Celsius) + 1.5;
      changed.Temperature = { Celsius: celsius, Fahrenheit: round((celsius * 9) / 5 + 32, 6) };
      out.push({ reading, label: `R${reading} conflict`, body: JSON.stringify(changed), faults: [...contentFaults, "conflict"] });
    }
  }

  if (config.shuffle) {
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
  }
  return out.map((message, i) => ({ ...message, seq: i + 1 }));
}

export function defaultConfig(now = Date.now()): GenerateConfig {
  return {
    seed: 42,
    count: 10,
    intervalMinutes: 15,
    startEpochMs: Math.floor(now / 60_000) * 60_000 - 10 * 15 * 60_000,
    device: { imei: "866088073468499", name: "G900001" },
    accountId: 478,
    shipment: { id: "SIM-0001/COLD-CHAIN", publicId: "SIM0000001", carrier: "SIMULATED" },
    route: ROUTE_PRESETS["pharr-bronx"]!,
    temperature: { baseC: 5, jitterC: 1.5 },
    faults: {},
    shuffle: false,
  };
}
