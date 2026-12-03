"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

export const MAX_MB = 25;

// Uploads files to storage under <jrf id>/ and registers each one.
export async function uploadFiles(jrfId: string, files: File[]): Promise<string | null> {
  const supabase = supabaseBrowser();
  // Check the whole batch before uploading anything.
  const bad = files.find((f) => f.size === 0 || f.size > MAX_MB * 1024 * 1024);
  if (bad) return bad.size === 0 ? `${bad.name} is empty.` : `${bad.name} is larger than ${MAX_MB} MB.`;
  for (const f of files) {
    const safe = f.name.replace(/[^\w.\- ]+/g, "_");
    const path = `${jrfId}/${crypto.randomUUID()}/${safe}`;
    const up = await supabase.storage.from("jrf-files").upload(path, f, { contentType: f.type || undefined });
    if (up.error) return `${f.name}: ${up.error.message}`;
    const reg = await supabase.from("jrf_attachments").insert({ jrf_id: jrfId, path, file_name: f.name, size_bytes: f.size });
    if (reg.error) return `${f.name}: ${reg.error.message}`;
  }
  return null;
}

export default function Uploader({ jrfId }: { jrfId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [count, setCount] = useState(0);
  const [done, setDone] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("files") as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (!files.length) return;
    setBusy(true);
    setError("");
    setDone("");
    const err = await uploadFiles(jrfId, files);
    setBusy(false);
    if (err) setError(err + " Files listed above were saved. Choose the failed file again to retry.");
    else setDone(`${files.length} file${files.length > 1 ? "s" : ""} added.`);
    input.value = "";
    setCount(0);
    router.refresh();
  }

  return (
    <form className="row" onSubmit={onSubmit}>
      <label className="row" style={{ fontWeight: 500 }}>Add documents
        <input name="files" type="file" multiple onChange={(e) => { setCount(e.currentTarget.files?.length ?? 0); setDone(""); }} /></label>
      <button type="submit" disabled={busy || count === 0}>{busy ? "Uploading" : count ? `Upload ${count}` : "Upload"}</button>
      {error && <span className="error" role="alert">{error}</span>}
      {done && <span role="status">{done}</span>}
    </form>
  );
}
