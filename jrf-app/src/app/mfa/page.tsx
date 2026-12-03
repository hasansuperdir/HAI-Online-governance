"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Mfa() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    const sb = supabaseBrowser();
    const { data: factors } = await sb.auth.mfa.listFactors();
    const totp = factors?.totp?.find((f) => f.status === "verified");
    if (!totp) return window.location.assign("/");
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
    if (error) { setBusy(false); return setError("That code did not work. Use the newest 6-digit code from your authenticator app."); }
    window.location.assign("/");
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto", width: "100%" }}>
      <h1>Two-step verification</h1>
      <p className="muted">Enter the 6-digit code from your authenticator app.</p>
      <form className="form" onSubmit={onSubmit}>
        <label>Code<input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Checking" : "Verify"}</button>
      </form>
    </div>
  );
}
