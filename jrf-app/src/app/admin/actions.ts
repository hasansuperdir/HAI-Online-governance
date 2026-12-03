"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

const ROLES = ["emo", "finance", "hai", "procurement", "legal", "admin"] as const;

const back = (msg?: string, ok?: string) =>
  redirect("/admin" + (msg ? "?error=" + encodeURIComponent(msg) : ok ? "?ok=" + encodeURIComponent(ok) : ""));

export async function saveDepartment(f: FormData) {
  const supabase = await supabaseServer();
  const id = String(f.get("id") || "");
  const row = {
    code: String(f.get("code") || "").trim().toUpperCase(),
    name: String(f.get("name") || "").trim(),
    head_id: String(f.get("head_id") || "") || null,
  };
  const { error } = id
    ? await supabase.from("departments").update(row).eq("id", id)
    : await supabase.from("departments").insert(row);
  revalidatePath("/admin");
  if (error) back(error.message.includes("departments_code_check") ? "Department code must be 3 capital letters, e.g. FAC" : error.message);
  back(undefined, `Department ${row.code} saved`);
}

export async function savePerson(f: FormData) {
  const supabase = await supabaseServer();
  const id = String(f.get("id"));
  const { error } = await supabase.from("profiles").update({
    full_name: String(f.get("full_name") || "").trim(),
    designation: String(f.get("designation") || "").trim(),
    department_id: String(f.get("department_id") || "") || null,
    is_active: f.get("is_active") === "on",
  }).eq("id", id);
  if (error) back(error.message);
  const wanted = ROLES.filter((r) => f.get(`role_${r}`) === "on");
  const { data: { user } } = await supabase.auth.getUser();
  if (id === user?.id && !wanted.includes("admin")) back("You cannot remove your own admin role.");
  const q = supabase.from("user_roles").delete().eq("user_id", id);
  const del = wanted.length ? await q.not("role", "in", `(${wanted.join(",")})`) : await q;
  if (del.error) back(del.error.message);
  if (wanted.length) {
    const ins = await supabase.from("user_roles").upsert(wanted.map((role) => ({ user_id: id, role })), { onConflict: "user_id,role", ignoreDuplicates: true });
    if (ins.error) back(ins.error.message);
  }
  revalidatePath("/admin");
  back(undefined, "Saved");
}
