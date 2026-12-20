"use client";

import { useState, type FormEvent } from "react";

export default function LoginForm() {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await fetch("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    setBusy(false);
    if (response.ok) window.location.reload();
    else if (response.status === 429) setError("Too many attempts. Wait a minute and try again.");
    else setError("That passcode is not right.");
  }

  return (
    <form onSubmit={submit} className="card">
      <label>
        Demo passcode
        <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} autoFocus required />
      </label>
      <button type="submit" disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
      {error && <p className="error">{error}</p>}
      <p className="muted">The passcode is in the submission email. API keys stay on the server.</p>
    </form>
  );
}
