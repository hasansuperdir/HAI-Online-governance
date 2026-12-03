"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Mfa() {
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    const sb = supabaseBrowser();
    const { data: factors } = await sb.auth.mfa.listFactors();
    const totp = factors?.totp?.find((f) => f.status === "verified");
    if (!totp) return window.location.assign("/");
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
    if (error) return setError("That code did not work. Use the newest 6-digit code from your authenticator app.");
    window.location.assign("/");
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto", width: "100%" }}>
      <h1>Two-step verification</h1>
      <p className="muted">Enter the 6-digit code from your authenticator app.</p>
      <form className="form" onSubmit={onSubmit}>
        <label>Code<input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required /></label>
        {error && <p className="error">{error}</p>}
        <button type="submit">Verify</button>
      </form>
    </div>
  );
}
