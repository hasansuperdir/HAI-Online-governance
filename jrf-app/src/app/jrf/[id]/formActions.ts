"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").replace(/,/g, "").trim();
  return s === "" ? null : Number(s); // NaN is rejected by the database
};
const txt = (v: FormDataEntryValue | null) => String(v ?? "").trim();
// An update that matches no row means the request moved on, or this person no longer holds it.
const NOT_SAVED = "Not saved: this request has moved to another step, or you no longer hold it. Refresh the page.";

// Department head: the Job Request Form. Saving does not submit; submitting is a separate step.
export async function saveJrfForm(f: FormData) {
  const id = txt(f.get("id"));
  const mode = txt(f.get("budget_mode")) || null;
  const nonRevenue = f.get("non_revenue") === "on";
  const row: Record<string, unknown> = {
    scope_of_work: txt(f.get("scope_of_work")),
    requirements: txt(f.get("requirements")),
    schedule_notes: txt(f.get("schedule_notes")),
    target_completion: txt(f.get("target_completion")) || null,
    target_fixed: f.get("target_fixed") === "on",
    benefit_justification: txt(f.get("benefit_justification")),
    budget_mode: mode,
    expense: txt(f.get("expense")) || null,
    // budgeted
    budget_code_id: mode === "budgeted" ? txt(f.get("budget_code_id")) || null : null,
    budget_amount: mode === "budgeted" ? num(f.get("budget_amount")) : null,
    // unbudgeted
    estimated_cost: mode === "unbudgeted" ? num(f.get("estimated_cost")) : null,
    funding: mode === "unbudgeted" ? txt(f.get("funding")) || null : null,
    non_revenue: mode === "unbudgeted" && nonRevenue,
    compliance_justification: mode === "unbudgeted" && nonRevenue ? txt(f.get("compliance_justification")) : "",
    life_cycle_cost: mode === "unbudgeted" && nonRevenue ? num(f.get("life_cycle_cost")) : null,
    discount_rate: mode === "unbudgeted" && !nonRevenue ? num(f.get("discount_rate")) : null,
    npv: mode === "unbudgeted" && !nonRevenue ? num(f.get("npv")) : null,
    irr_pct: mode === "unbudgeted" && !nonRevenue ? num(f.get("irr_pct")) : null,
    payback_years: mode === "unbudgeted" && !nonRevenue ? num(f.get("payback_years")) : null,
    roi_pct: mode === "unbudgeted" && !nonRevenue ? num(f.get("roi_pct")) : null,
  };
  if (row.discount_rate != null && Number(row.discount_rate) < 8) {
    redirect(`/jrf/${id}?open=form&error=` + encodeURIComponent("Discount rate must be at least 8%."));
  }
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("jrfs").update(row).eq("id", id).select("id, priority");
  revalidatePath(`/jrf/${id}`);
  const msg = error?.message ?? (!data?.length ? NOT_SAVED : null);
  const next = data?.[0]?.priority === "legal" ? "Legal" : "EMO";
  redirect(`/jrf/${id}?open=form` + (msg ? "&error=" + encodeURIComponent(msg) : "&ok=" + encodeURIComponent(`Job Request Form saved. Sign and submit it to ${next} from Your action when ready.`)) + "#form");
}

// HAI: project code and name, required before accepting the request as a project.
export async function saveProjectIdentity(f: FormData) {
  const id = txt(f.get("id"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("jrfs").update({
    project_code: txt(f.get("project_code")).toUpperCase() || null,
    project_name: txt(f.get("project_name")) || null,
  }).eq("id", id).select("id");
  revalidatePath(`/jrf/${id}`);
  const msg = error ? (error.message.includes("duplicate") ? "That project code is already used." : error.message) : !data?.length ? NOT_SAVED : null;
  redirect(`/jrf/${id}?open=identity` + (msg ? "&error=" + encodeURIComponent(msg) : "&ok=" + encodeURIComponent("Project code and name saved.")) + "#identity");
}

// Originator: edit the title and request text while the request is a draft or returned to them.
export async function saveRequest(f: FormData) {
  const id = txt(f.get("id"));
  const title = txt(f.get("title"));
  const description = txt(f.get("description"));
  if (!title || !description) redirect(`/jrf/${id}?open=request&error=` + encodeURIComponent("Title and request text are required."));
  if (title.length > 120 || description.length > 500) redirect(`/jrf/${id}?open=request&error=` + encodeURIComponent("Title is limited to 120 characters and the request text to 500."));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("jrfs").update({ title, description }).eq("id", id).select("id");
  revalidatePath(`/jrf/${id}`);
  const msg = error?.message ?? (!data?.length ? NOT_SAVED : null);
  redirect(`/jrf/${id}?open=request` + (msg ? "&error=" + encodeURIComponent(msg) : "&ok=" + encodeURIComponent("Request saved. Submit it from Your action when ready.")) + "#request");
}
