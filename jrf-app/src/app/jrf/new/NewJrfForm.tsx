"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { uploadFiles, MAX_MB } from "@/components/Uploader";

export default function NewJrfForm({ departmentId, userId }: { departmentId: string | null; userId: string }) {
  const [error, setError] = useState(departmentId ? "" : "Your account has no department yet. Ask the HAI admin to assign one.");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!departmentId) return;
    const f = new FormData(e.currentTarget);
    const priority = String(f.get("priority") || "normal");
    const reason = String(f.get("priority_reason") || "").trim();
    if (priority !== "normal" && !reason) return setError("Write why it is urgent or a legal obligation.");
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
    const files = (f.getAll("files") as File[]).filter((x) => x.size > 0);
    const upErr = files.length ? await uploadFiles(data.id, files) : null;
    window.location.assign(`/jrf/${data.id}` + (upErr ? "?error=" + encodeURIComponent("Request saved, but a file failed: " + upErr) : ""));
  }

  return (
    <form className="card form" onSubmit={onSubmit}>
      <p className="muted">Describe what is needed. Your department head evaluates it next and completes the Job Request Form.</p>
      <label>Title<input name="title" required maxLength={120} placeholder="e.g. Shading removal in courtyard" /></label>
      <label>What is needed and why<textarea name="description" required /></label>
      <div className="grid2">
        <label>Priority
          <select name="priority" defaultValue="normal">
            <option value="normal">Normal</option>
            <option value="urgent">Urgent</option>
            <option value="legal">Legal obligation</option>
          </select>
        </label>
        <label>Reason for urgency or legal obligation<input name="priority_reason" placeholder="Required unless Normal" /></label>
      </div>
      <label>Supporting documents (photos, drawings, letters; up to {MAX_MB} MB each)<input name="files" type="file" multiple /></label>
      {error && <p className="error">{error}</p>}
      <div className="row"><button type="submit" disabled={busy || !departmentId}>{busy ? "Saving" : "Save as draft"}</button><span className="muted">You submit it from the next page.</span></div>
    </form>
  );
}
