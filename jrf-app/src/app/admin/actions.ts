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
  // One database call: checks first, then profile and roles together, or nothing at all.
  const { error } = await supabase.rpc("admin_save_person", {
    p_user: String(f.get("id")),
    p_full_name: String(f.get("full_name") || "").trim(),
    p_designation: String(f.get("designation") || "").trim(),
    p_department: String(f.get("department_id") || "") || null,
    p_active: f.get("is_active") === "on",
    p_roles: ROLES.filter((r) => f.get(`role_${r}`) === "on"),
  });
  revalidatePath("/admin");
  if (error) back(error.message);
  back(undefined, "Saved");
}
