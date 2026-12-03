"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Login() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "link")
      setError("That link has expired or was already used. Ask for a new one.");
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const { error } = await supabaseBrowser().auth.signInWithPassword({
      email: String(f.get("email")),
      password: String(f.get("password")),
    });
    if (error) {
      setError("Email or password is wrong.");
      setBusy(false);
      return;
    }
    const next = new URLSearchParams(window.location.search).get("next") || "/";
    window.location.assign(next.startsWith("/") && !next.startsWith("//") ? next : "/");
  }

  return (
    <div className="card" style={{ maxWidth: 420, margin: "40px auto", width: "100%" }}>
      <h1>Sign in</h1>
      <p className="muted">Accounts are created by the HAI admin.</p>
      <form className="form" onSubmit={onSubmit}>
        <label>Email<input id="email" name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input id="password" name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
      </form>
      <p className="muted"><a href="/forgot">Forgot your password?</a></p>
    </div>
  );
}
