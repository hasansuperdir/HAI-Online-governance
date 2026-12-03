"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

// One server entry point for every workflow button. The database decides if the action is allowed.
export async function transition(formData: FormData) {
  const id = String(formData.get("id") || "");
  const action = String(formData.get("action") || "");
  const comment = String(formData.get("comment") || "").trim();
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("jrf_transition", { p_jrf: id, p_action: action, p_comment: comment });
  revalidatePath(`/jrf/${id}`);
  revalidatePath("/");
  redirect(`/jrf/${id}` + (error
    ? `?error=${encodeURIComponent(error.message)}&draft=${encodeURIComponent(comment.slice(0, 1000))}&act=${encodeURIComponent(action)}#action`
    : `?ok=${encodeURIComponent("Done. The next person has been given the task.")}`));
}
