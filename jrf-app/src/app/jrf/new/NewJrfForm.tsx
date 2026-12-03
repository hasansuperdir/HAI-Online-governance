"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { uploadFiles, MAX_MB } from "@/components/Uploader";

export default function NewJrfForm({ departmentId, userId }: { departmentId: string | null; userId: string }) {
  const [error, setError] = useState(departmentId ? "" : "Your account has no department yet. Ask the HAI admin to assign one.");
  const [busy, setBusy] = useState(false);
  const [priority, setPriority] = useState("normal");
  const [desc, setDesc] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!departmentId) return;
    const f = new FormData(e.currentTarget);
    const priority = String(f.get("priority") || "normal");
    const reason = String(f.get("priority_reason") || "").trim();
    if (priority !== "normal" && !reason) return setError("Write the reason for this priority.");
    if (!String(f.get("title") || "").trim() || !String(f.get("description") || "").trim()) return setError("Title and request text are required.");
    const files = (f.getAll("files") as File[]).filter((x) => x.size > 0);
    if (priority === "authority" && !files.length)
      return setError("Authority obligation: attach the proof (regulation, memorandum, authority letter or email).");
    setBusy(true);
    setError("");
    const supabase = supabaseBrowser();
    const { data, error } = await supabase.from("jrfs").insert({
      title: String(f.get("title") || "").trim(),
      description: String(f.get("description") || "").trim(),
      priority,
      priority_reason: reason,
      originator_id: userId,
      department_id: departmentId,
    }).select("id").single();
    if (error || !data) { setBusy(false); return setError(error?.message ?? "Could not save"); }
    const upErr = files.length ? await uploadFiles(data.id, files) : null;
    window.location.assign(`/jrf/${data.id}` + (upErr ? "?error=" + encodeURIComponent("Request saved, but a file failed: " + upErr) : ""));
  }

  return (
    <form className="card form" onSubmit={onSubmit}>
      <p className="muted">Describe what is needed. Your department head evaluates it next and completes the Job Request Form.</p>
      <label>Title<input name="title" required maxLength={120} placeholder="e.g. Shading removal in courtyard" /></label>
      <label>What is needed and why <span className="muted">({desc.length}/500)</span>
        <textarea name="description" required maxLength={500} rows={7} value={desc} onChange={(e) => setDesc(e.target.value)}
          placeholder="What is the problem or need, where, and why it matters. Up to 500 characters." /></label>
      <div className="grid2">
        <label>Priority
          <select name="priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="normal">Normal</option>
            <option value="urgent">Urgent</option>
            <option value="legal">Legal obligation</option>
            <option value="authority">Authority obligation</option>
          </select>
        </label>
        <label>Reason for the priority{priority !== "normal" && " *"}<input name="priority_reason" required={priority !== "normal"} maxLength={300} placeholder={priority === "authority" ? "Which authority, which requirement, deadline" : "Required unless Normal"} /></label>
      </div>
      <label>{priority === "authority" ? <strong>Proof of the authority requirement (required): regulation, memorandum, letter or email</strong> : "Supporting documents (photos, drawings, letters)"} <span className="muted">up to {MAX_MB} MB each</span>
        <input name="files" type="file" multiple required={priority === "authority"} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button type="submit" disabled={busy || !departmentId}>{busy ? "Saving" : "Save as draft"}</button><span className="muted">You submit it from the next page.</span></div>
    </form>
  );
}
