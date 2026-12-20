"use client";

import { useState } from "react";

import type { Sample } from "@/lib/samples";

import type { OutgoingMessage } from "./useResults";

interface Props {
  samples: Sample[];
  busy: boolean;
  onSend: (messages: OutgoingMessage[]) => void;
}

const toMessage = (s: Sample): OutgoingMessage => ({ source: `Sample #${s.index} ${s.name}`, faults: [], body: s.text });

export default function SamplesPanel({ samples, busy, onSend }: Props) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<number | null>(null);

  const toggle = (index: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <section className="card">
      <p className="muted">
        The 13 supplied payloads, sent exactly as written in the fixture file. They are sent one at a time in the
        order shown, which matters for the duplicate and conflict samples.
      </p>
      <div className="actions">
        <button disabled={busy} onClick={() => onSend(samples.map(toMessage))}>Send all {samples.length}</button>
        <button disabled={busy || selected.size === 0} onClick={() => onSend(samples.filter((s) => selected.has(s.index)).map(toMessage))}>
          Send selected ({selected.size})
        </button>
      </div>
      <table>
        <thead>
          <tr><th></th><th>#</th><th>Name</th><th>Description</th><th></th></tr>
        </thead>
        <tbody>
          {samples.map((s) => (
            <tr key={s.index}>
              <td><input type="checkbox" aria-label={`Select sample ${s.index}`} checked={selected.has(s.index)} onChange={() => toggle(s.index)} /></td>
              <td>{s.index}</td>
              <td>{s.name}</td>
              <td className="muted">
                {s.description}
                {open === s.index && <pre>{s.text}</pre>}
              </td>
              <td className="nowrap">
                <button className="link" onClick={() => setOpen(open === s.index ? null : s.index)}>{open === s.index ? "Hide" : "Payload"}</button>
                <button className="small" disabled={busy} onClick={() => onSend([toMessage(s)])}>Send</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
