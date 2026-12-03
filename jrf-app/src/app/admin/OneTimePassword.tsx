"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ROLE_LABEL } from "./labels";

type Dept = { id: string; code: string; name: string };

// The one-time password is shown here once and never stored in readable form.
function Handover({ email, pw, onClose }: { email: string; pw: string; onClose: () => void }) {
  const [copied, setCopied] = useState("");
  const text = `HAI Job Requests: https://hai-jrf.vercel.app\nEmail: ${email}\nOne-time password: ${pw}\nYou will be asked to choose your own password at first sign-in.`;
  return (
    <div className="card" style={{ borderColor: "var(--accent)" }}>
      <p><strong>Give this to {email} privately.</strong> It is shown only once.</p>
      <pre style={{ whiteSpace: "pre-wrap", userSelect: "all" }}>{text}</pre>
      <div className="row">
        <button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied("Copied."), () => setCopied("Copy failed: select the text and copy it by hand."))}>Copy</button>
        <button type="button" className="back" onClick={onClose}>I have handed it over: hide</button>
        {copied && <span role="status">{copied}</span>}
      </div>
    </div>
  );
}

export function AddPerson({ departments }: { departments: Dept[] }) {
  const [result, setResult] = useState<{ email: string; pw: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError("");
    const email = String(f.get("email")).trim().toLowerCase();
    const { data, error } = await supabaseBrowser().rpc("admin_create_user", {
      p_email: email,
      p_full_name: String(f.get("full_name")).trim(),
      p_designation: String(f.get("designation")).trim(),
      p_department: String(f.get("department_id") || "") || null,
      p_roles: Object.keys(ROLE_LABEL).filter((r) => f.get(`role_${r}`) === "on"),
    });
    setBusy(false);
    if (error) return setError(error.message);
    setResult({ email, pw: data as string });
    form.reset();
  }

  return (
    <>
      <form className="form" onSubmit={onSubmit}>
        <div className="grid2">
          <label>Full name<input name="full_name" required /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Position<input name="designation" placeholder="e.g. Facilities Manager" /></label>
          <label>Department
            <select name="department_id" defaultValue="">
              <option value="">None yet</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.code} {d.name}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="row" style={{ border: 0, padding: 0 }}>
          <legend className="muted">Roles (leave empty for an ordinary requester)</legend>
          {Object.entries(ROLE_LABEL).map(([r, l]) => <label key={r} className="row"><input type="checkbox" name={`role_${r}`} /> {l}</label>)}
        </fieldset>
        {error && <p className="error">{error}</p>}
        <div><button type="submit" disabled={busy}>{busy ? "Creating" : "Create account"}</button></div>
      </form>
      {result && <Handover email={result.email} pw={result.pw} onClose={() => setResult(null)} />}
    </>
  );
}

export function ResetButton({ userId, email }: { userId: string; email: string }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!window.confirm(`Give ${email} a new one-time password? Their current password stops working.`)) return;
    setBusy(true); setError("");
    const { data, error } = await supabaseBrowser().rpc("admin_reset_password", { p_user: userId });
    setBusy(false);
    if (error) setError(error.message); else setPw(data as string);
  }
  return (
    <>
      <button type="button" className="back" onClick={go} disabled={busy}>{busy ? "Creating" : "New one-time password"}</button>
      {error && <span className="error">{error}</span>}
      {pw && <Handover email={email} pw={pw} onClose={() => setPw("")} />}
    </>
  );
}
