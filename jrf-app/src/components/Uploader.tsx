"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

export const MAX_MB = 25;

// Uploads files to storage under <jrf id>/ and registers each one.
export async function uploadFiles(jrfId: string, files: File[]): Promise<string | null> {
  const supabase = supabaseBrowser();
  for (const f of files) {
    if (f.size > MAX_MB * 1024 * 1024) return `${f.name} is larger than ${MAX_MB} MB.`;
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

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("files") as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (!files.length) return;
    setBusy(true);
    setError("");
    const err = await uploadFiles(jrfId, files);
    setBusy(false);
    if (err) setError(err);
    input.value = "";
    router.refresh();
  }

  return (
    <form className="row" onSubmit={onSubmit}>
      <input name="files" type="file" multiple />
      <button type="submit" disabled={busy}>{busy ? "Uploading" : "Upload"}</button>
      {error && <span className="error">{error}</span>}
    </form>
  );
}
