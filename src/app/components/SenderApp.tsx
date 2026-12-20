"use client";

import { useState } from "react";

import { PROFILE_IDS, PROFILE_LABELS, type ProfileId } from "@/lib/profiles";
import type { Sample } from "@/lib/samples";

import GeneratePanel from "./GeneratePanel";
import ResultsPanel from "./ResultsPanel";
import SamplesPanel from "./SamplesPanel";
import { useResults } from "./useResults";

interface Props {
  samples: Sample[];
  profiles: Record<ProfileId, boolean>;
  apiHost: string;
}

export default function SenderApp({ samples, profiles, apiHost }: Props) {
  const [mode, setMode] = useState<"samples" | "generate">("samples");
  const [profile, setProfile] = useState<ProfileId>(profiles["account-478"] ? "account-478" : "invalid-key");
  const results = useResults();

  async function signOut() {
    await fetch("/api/session", { method: "DELETE" });
    window.location.reload();
  }

  return (
    <main>
      <header className="topbar">
        <h1>Mock Tive Sender</h1>
        <span className="muted">→ {apiHost}</span>
        <label className="inline">
          Send as
          <select value={profile} onChange={(e) => setProfile(e.target.value as ProfileId)}>
            {PROFILE_IDS.map((id) => (
              <option key={id} value={id} disabled={!profiles[id]}>
                {PROFILE_LABELS[id]}
                {profiles[id] ? "" : " (not configured)"}
              </option>
            ))}
          </select>
        </label>
        <button className="link" onClick={signOut}>Sign out</button>
      </header>

      <nav className="tabs">
        <button className={mode === "samples" ? "active" : ""} onClick={() => setMode("samples")}>
          Samples ({samples.length})
        </button>
        <button className={mode === "generate" ? "active" : ""} onClick={() => setMode("generate")}>
          Generate
        </button>
      </nav>

      {mode === "samples" ? (
        <SamplesPanel samples={samples} busy={results.busy} onSend={(messages) => results.sendAll(messages, profile)} />
      ) : (
        <GeneratePanel busy={results.busy} onSend={(messages) => results.sendAll(messages, profile)} />
      )}

      <ResultsPanel rows={results.rows} onRefresh={results.refresh} onClear={results.clear} />
    </main>
  );
}
