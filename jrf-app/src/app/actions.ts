"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function transition(formData: FormData) {
  const id = String(formData.get("id"));
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("jrf_transition", {
    p_jrf: id,
    p_action: String(formData.get("action")),
    p_comment: String(formData.get("comment") || ""),
  });
  revalidatePath(`/jrf/${id}`);
  redirect(`/jrf/${id}` + (error ? "?error=" + encodeURIComponent(error.message) : ""));
}
