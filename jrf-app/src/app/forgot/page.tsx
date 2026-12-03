"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Forgot() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const email = String(new FormData(e.currentTarget).get("email"));
    const { error } = await supabaseBrowser().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset`,
    });
    setBusy(false);
    // Same message whether or not the address exists, so the page does not reveal accounts.
    if (error && error.status !== 400) setError("Could not send the email. Try again in a minute.");
    else setSent(true);
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto", width: "100%" }}>
      <h1>Reset password</h1>
      {sent ? (
        <p>If an account exists for that address, an email with a reset link is on its way. Open the link in this browser.</p>
      ) : (
        <form className="form" onSubmit={onSubmit}>
          <label>Email<input name="email" type="email" autoComplete="username" required /></label>
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? "Sending" : "Send reset link"}</button>
        </form>
      )}
      <p className="muted"><a href="/login">Back to sign in</a></p>
    </div>
  );
}
