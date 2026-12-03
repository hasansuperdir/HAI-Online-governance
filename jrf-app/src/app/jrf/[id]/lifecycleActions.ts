"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function recordStage(f: FormData) {
  const id = String(f.get("id"));
  const section = String(f.get("section") || "lifecycle");
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("lifecycle_events").insert({
    jrf_id: id, stage: Number(f.get("stage")), kind: String(f.get("kind")),
    occurred_on: String(f.get("occurred_on") || ""), owner: String(f.get("owner") || "").trim(),
    reason: String(f.get("reason") || "").trim(), disposition: String(f.get("disposition") || "").trim(),
    evidence: String(f.get("evidence") || "").trim(), actor_id: user!.id,
  });
  revalidatePath(`/jrf/${id}`);
  const msg = error ? (error.message.includes("row-level security") ? "You cannot record this stage at this step." : error.message) : null;
  redirect(`/jrf/${id}?` + (msg ? `error=${encodeURIComponent(msg)}&open=${section}` : `ok=${encodeURIComponent("Stage recorded.")}&open=${section}`) + `#${section}`);
}
