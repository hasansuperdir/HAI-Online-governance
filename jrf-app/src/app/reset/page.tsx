"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Reset() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get("password"));
    if (password.length < 10) return setError("Use at least 10 characters.");
    if (password !== String(f.get("confirm"))) return setError("The two passwords are different.");
    setBusy(true);
    setError("");
    const supabase = supabaseBrowser();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) { setBusy(false); return setError(error.message); }
    const flag = await supabase.rpc("password_changed");
    if (flag.error) { setBusy(false); return setError("Your password was changed, but the account could not be updated. Click Save password again."); }
    window.location.assign("/");
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto", width: "100%" }}>
      <h1>Set a new password</h1>
      <p className="muted">If you signed in with a one-time password from the HAI admin, choose your own now. Nobody else will know it.</p>
      <form className="form" onSubmit={onSubmit}>
        <label>New password <span className="muted">(at least 10 characters)</span><input minLength={10} name="password" type="password" autoComplete="new-password" required /></label>
        <label>Repeat it<input name="confirm" type="password" autoComplete="new-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Saving" : "Save password"}</button>
      </form>
    </div>
  );
}
