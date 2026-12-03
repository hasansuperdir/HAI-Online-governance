"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function createJrf(formData: FormData) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("department_id").eq("id", user.id).single();
  if (!me?.department_id) redirect("/jrf/new?error=" + encodeURIComponent("Your account has no department yet. Ask the HAI admin."));
  const priority = String(formData.get("priority") || "normal");
  const reason = String(formData.get("priority_reason") || "").trim();
  if (priority !== "normal" && !reason) redirect("/jrf/new?error=" + encodeURIComponent("Write why it is urgent or a legal obligation."));
  const { data, error } = await supabase.from("jrfs").insert({
    title: String(formData.get("title") || "").trim(),
    description: String(formData.get("description") || "").trim(),
    priority,
    priority_reason: reason,
    originator_id: user.id,
    department_id: me.department_id,
  }).select("id").single();
  if (error || !data) redirect("/jrf/new?error=" + encodeURIComponent(error?.message ?? "Could not save"));
  redirect(`/jrf/${data.id}`);
}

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
