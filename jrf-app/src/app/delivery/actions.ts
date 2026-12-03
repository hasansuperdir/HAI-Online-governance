"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

const back = (id: string, sec: string, err: string | null, ok: string) =>
  redirect(`/delivery/${id}?open=${sec}&` + (err ? `error=${encodeURIComponent(err)}` : `ok=${encodeURIComponent(ok)}`) + `#${sec}`);
const plain = (m: string) => (m.includes("row-level security") ? "You do not have permission for this on this project." : m);

export async function addMember(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_members").insert({
    jrf_id: id, user_id: String(f.get("user_id") || ""), role: String(f.get("role") || ""),
    discipline: String(f.get("discipline") || "").trim(),
  });
  revalidatePath(`/delivery/${id}`);
  back(id, "team", error ? (error.code === "23505" ? "That person already has this role on the project." : plain(error.message)) : null, "Member added.");
}

export async function removeMember(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { error, count } = await supabase.from("delivery_members").delete({ count: "exact" })
    .eq("jrf_id", id).eq("user_id", String(f.get("user_id"))).eq("role", String(f.get("role")));
  revalidatePath(`/delivery/${id}`);
  back(id, "team", error ? plain(error.message) : count ? null : "Not removed: you do not have permission.", "Member removed.");
}

export async function setLead(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("delivery_projects").update({ lead_id: String(f.get("lead_id") || "") || null }).eq("jrf_id", id).select("jrf_id");
  revalidatePath(`/delivery/${id}`);
  back(id, "team", error ? plain(error.message) : data?.length ? null : "Not changed: you do not have permission.", "Project lead changed.");
}

export async function addModuleAdmin(f: FormData) {
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_admins").insert({ user_id: String(f.get("user_id") || "") });
  revalidatePath("/delivery");
  redirect("/delivery?" + (error ? `error=${encodeURIComponent(error.code === "23505" ? "Already a module administrator." : plain(error.message))}` : "ok=Module+administrator+added."));
}

export async function removeModuleAdmin(f: FormData) {
  const supabase = await supabaseServer();
  const { error, count } = await supabase.from("delivery_admins").delete({ count: "exact" }).eq("user_id", String(f.get("user_id")));
  revalidatePath("/delivery");
  redirect("/delivery?" + (error || !count ? `error=${encodeURIComponent(error ? plain(error.message) : "Not removed: you do not have permission.")}` : "ok=Module+administrator+removed."));
}
