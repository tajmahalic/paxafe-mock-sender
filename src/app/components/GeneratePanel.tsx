"use client";

import { useState } from "react";

import {
  FAULT_KINDS,
  FAULTS,
  LIMITS,
  defaultConfig,
  generate,
  validateConfig,
  type FaultKind,
  type GenerateConfig,
  type GeneratedMessage,
} from "@/lib/generate/generate";
import { ROUTE_PRESETS } from "@/lib/generate/route";

import type { OutgoingMessage } from "./useResults";

interface Props {
  busy: boolean;
  onSend: (messages: OutgoingMessage[]) => void;
}

/** datetime-local value (UTC) <-> epoch ms. The form works in UTC to match EntryTimeUtc. */
const toInput = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const fromInput = (value: string) => Date.parse(`${value}:00Z`);

const toMessage = (m: GeneratedMessage): OutgoingMessage => ({ source: `Generated ${m.label}`, faults: m.faults, body: m.body });

export default function GeneratePanel({ busy, onSend }: Props) {
  const [config, setConfig] = useState<GenerateConfig>(() => defaultConfig());
  const [routeId, setRouteId] = useState("pharr-bronx");
  const [preview, setPreview] = useState<GeneratedMessage[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const problems = validateConfig(config);

  const set = (patch: Partial<GenerateConfig>) => {
    setConfig((c) => ({ ...c, ...patch }));
    setPreview(null);
  };
  const setFault = (kind: FaultKind, percent: number) =>
    set({ faults: { ...config.faults, [kind]: Math.min(100, Math.max(0, percent)) / 100 } });

  const build = () => (problems.length === 0 ? generate(config) : null);

  return (
    <section className="card">
      <p className="muted">
        A simulated device travelling a route, one reading per interval. Faults are injected per reading with the
        chosen probability. The same seed always gives the same batch.
      </p>
      <div className="grid">
        <label>Route
          <select value={routeId} onChange={(e) => { setRouteId(e.target.value); set({ route: ROUTE_PRESETS[e.target.value]! }); }}>
            {Object.entries(ROUTE_PRESETS).map(([id, r]) => (
              <option key={id} value={id}>{r.from.label} → {r.to.label}</option>
            ))}
          </select>
        </label>
        <label>Readings (1–{LIMITS.maxCount})
          <input type="number" min={1} max={LIMITS.maxCount} value={config.count} onChange={(e) => set({ count: Number(e.target.value) })} />
        </label>
        <label>Interval (minutes)
          <input type="number" min={1} value={config.intervalMinutes} onChange={(e) => set({ intervalMinutes: Number(e.target.value) })} />
        </label>
        <label>First reading (UTC)
          <input type="datetime-local" value={toInput(config.startEpochMs)} onChange={(e) => set({ startEpochMs: fromInput(e.target.value) })} />
        </label>
        <label>DeviceId (IMEI, 15 digits)
          <input value={config.device.imei} onChange={(e) => set({ device: { ...config.device, imei: e.target.value.trim() } })} />
        </label>
        <label>DeviceName
          <input value={config.device.name} onChange={(e) => set({ device: { ...config.device, name: e.target.value } })} />
        </label>
        <label>AccountId in payload (blank = omit)
          <input value={config.accountId ?? ""} onChange={(e) => set({ accountId: e.target.value.trim() === "" ? null : Number(e.target.value) })} />
        </label>
        <label>Temperature °C (base ± jitter)
          <span className="pair">
            <input type="number" step="0.1" value={config.temperature.baseC} onChange={(e) => set({ temperature: { ...config.temperature, baseC: Number(e.target.value) } })} />
            <input type="number" step="0.1" min={0} value={config.temperature.jitterC} onChange={(e) => set({ temperature: { ...config.temperature, jitterC: Number(e.target.value) } })} />
          </span>
        </label>
        <label>Seed
          <input type="number" value={config.seed} onChange={(e) => set({ seed: Number(e.target.value) })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={config.shuffle} onChange={(e) => set({ shuffle: e.target.checked })} /> Send in shuffled order
        </label>
      </div>

      <h3>Faults (% of readings)</h3>
      <div className="grid faults">
        {FAULT_KINDS.map((kind) => (
          <label key={kind} title={FAULTS[kind].description}>
            {FAULTS[kind].label}
            <input type="number" min={0} max={100} step={5} value={Math.round((config.faults[kind] ?? 0) * 100)} onChange={(e) => setFault(kind, Number(e.target.value))} />
            <small className="muted">{FAULTS[kind].description}</small>
          </label>
        ))}
      </div>

      {problems.length > 0 && <ul className="error">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}

      <div className="actions">
        <button disabled={problems.length > 0} onClick={() => setPreview(build())}>Preview</button>
        <button disabled={busy || problems.length > 0} onClick={() => {
          const batch = preview ?? build();
          if (batch) { setPreview(batch); onSend(batch.map(toMessage)); }
        }}>
          Send batch{preview ? ` (${preview.length})` : ""}
        </button>
      </div>

      {preview && (
        <table>
          <thead><tr><th>Order</th><th>Reading</th><th>Faults</th><th>Bytes</th><th></th></tr></thead>
          <tbody>
            {preview.map((m) => (
              <tr key={m.seq}>
                <td>{m.seq}</td>
                <td>{m.label}{open === m.seq && <pre>{m.body.length > 4000 ? `${m.body.slice(0, 4000)}… (truncated)` : m.body}</pre>}</td>
                <td>{m.faults.join(", ") || "—"}</td>
                <td>{m.body.length.toLocaleString()}</td>
                <td><button className="link" onClick={() => setOpen(open === m.seq ? null : m.seq)}>{open === m.seq ? "Hide" : "Payload"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
