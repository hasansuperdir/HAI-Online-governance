"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

const MAX_MB = 50;

// Uploads the file into the restricted project folder, then records the revision.
// The database refuses the revision if the file is missing, the path is wrong, or the previous revision is still in review.
export default function RevisionUpload({ jrfId, docId, suggested }: { jrfId: string; docId: string; suggested: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const file = fd.get("file") as File | null;
    const rev = String(fd.get("rev") || "").trim();
    setError("");
    if (!file || !file.size) return setError("Choose the file for this revision.");
    if (file.size > MAX_MB * 1024 * 1024) return setError(`The file is larger than ${MAX_MB} MB.`);
    if (!/^[A-Za-z0-9.\-]{1,10}$/.test(rev)) return setError("Revision code: up to 10 letters, numbers, dots or dashes, for example P01 or C02.");
    setBusy(true);
    const supabase = supabaseBrowser();
    const revId = crypto.randomUUID();
    const path = `${jrfId}/${docId}/${revId}/${file.name.replace(/[^\w.\- ]+/g, "_")}`;
    const up = await supabase.storage.from("delivery-docs").upload(path, file, { contentType: file.type || undefined });
    if (up.error) { setBusy(false); return setError(`Upload failed: ${up.error.message}`); }
    const { error: e2 } = await supabase.from("delivery_doc_revisions").insert({
      id: revId, document_id: docId, jrf_id: jrfId, rev, path, file_name: file.name, size_bytes: file.size,
      note: String(fd.get("note") || "").trim(), review_due: String(fd.get("review_due") || "") || null,
    });
    setBusy(false);
    if (e2) return setError(e2.code === "23505" ? "That revision code already exists for this document." : e2.message.includes("row-level security") ? "You do not have permission for this on this project." : e2.message);
    form.reset();
    router.replace(`/delivery/${jrfId}/documents/${docId}?ok=${encodeURIComponent(`Revision ${rev.toUpperCase()} submitted for review.`)}`);
    router.refresh();
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <div className="grid2">
        <label>Revision<input name="rev" required maxLength={10} defaultValue={suggested} /></label>
        <label>Review due (optional)<input name="review_due" type="date" /></label>
        <label>File (up to {MAX_MB} MB)<input name="file" type="file" required /></label>
        <label>Note (optional)<input name="note" maxLength={2000} placeholder="What changed in this revision" /></label>
      </div>
      <div><button type="submit" disabled={busy}>{busy ? "Uploading" : "Submit revision for review"}</button></div>
      {error && <p className="error" role="alert" style={{ margin: 0 }}>{error}</p>}
    </form>
  );
}
