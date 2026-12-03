"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

type Enroll = { id: string; qr: string; secret: string };

export default function Account() {
  const sb = supabaseBrowser();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [msg, setMsg] = useState("");

  async function refresh() {
    const { data, error } = await sb.auth.mfa.listFactors();
    if (error) { setEnabled(null); return setMsg("Could not check two-step verification. Refresh the page."); }
    setEnabled(Boolean(data?.totp?.some((f) => f.status === "verified")));
  }
  const [busy, setBusy] = useState(false);
  useEffect(() => { refresh(); }, []);

  async function start() {
    setMsg("");
    const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `HAI ${Date.now()}` });
    if (error || !data) return setMsg("Could not start two-step setup. Try again.");
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!enroll) return;
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: enroll.id, code });
    if (error) return setMsg("That code did not work. Try the newest code.");
    setEnroll(null);
    setMsg("Two-step verification is on. You will be asked for a code at each sign-in.");
    refresh();
  }

  async function turnOff() {
    if (!window.confirm("Turn off two-step verification? Signing in will need only your password.")) return;
    setBusy(true);
    const { data } = await sb.auth.mfa.listFactors();
    for (const f of data?.totp ?? []) {
      const { error } = await sb.auth.mfa.unenroll({ factorId: f.id });
      if (error) { setBusy(false); setMsg("Could not turn it off: " + error.message); return refresh(); }
    }
    setBusy(false);
    setMsg("Two-step verification is off.");
    refresh();
  }

  async function cancelSetup() {
    if (enroll) await sb.auth.mfa.unenroll({ factorId: enroll.id });
    setEnroll(null);
    setMsg("");
  }

  return (
    <>
      <h1>Account</h1>
      <section className="card form">
        <h2>Two-step verification</h2>
        <p className="muted">Optional. With it on, signing in also needs a code from an authenticator app (Google Authenticator, Microsoft Authenticator).</p>
        {enabled === null ? <p className="muted">Checking</p> : enabled ? (
          <div className="row"><span className="pill">On</span><button className="stop" type="button" onClick={turnOff} disabled={busy}>{busy ? "Turning off" : "Turn off"}</button></div>
        ) : !enroll ? (
          <div><button type="button" onClick={start}>Turn on</button></div>
        ) : (
          <form className="form" onSubmit={confirm}>
            <p>Scan this code with your authenticator app, then enter the 6-digit code it shows.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enroll.qr} alt="QR code for your authenticator app" width={180} height={180} />
            <p className="muted">Or type this key: <code>{enroll.secret}</code></p>
            <label>Code<input id="enroll-code" name="code" inputMode="numeric" pattern="[0-9]{6}" required /></label>
            <div className="row"><button type="submit">Confirm</button><button type="button" className="back" onClick={cancelSetup}>Cancel setup</button></div>
          </form>
        )}
        {msg && <p>{msg}</p>}
      </section>
    </>
  );
}
