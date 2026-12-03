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

// Document Control. Rules (permissions, latest revision only, acceptance before formal issue) are enforced in the database.
const docBack = (id: string, doc: string, err: string | null, ok: string) =>
  redirect(`/delivery/${id}/documents/${doc}?` + (err ? `error=${encodeURIComponent(err)}` : `ok=${encodeURIComponent(ok)}`));

export async function registerDocument(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("delivery_documents").insert({
    jrf_id: id, doc_no: String(f.get("doc_no") || "").trim(), title: String(f.get("title") || "").trim(),
    discipline: String(f.get("discipline") || "").trim(), doc_type: String(f.get("doc_type") || "").trim(),
  }).select("id").single();
  revalidatePath(`/delivery/${id}`);
  if (error || !data) back(id, "documents", error?.code === "23505" ? "That document number is already registered on this project." : plain(error?.message ?? "Not registered."), "");
  docBack(id, data!.id, null, "Document registered. Submit the first revision below.");
}

export async function recordReview(f: FormData) {
  const id = String(f.get("id")), doc = String(f.get("doc"));
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_doc_reviews").insert({
    revision_id: String(f.get("revision_id")), jrf_id: id, outcome: String(f.get("outcome") || ""), comments: String(f.get("comments") || "").trim(),
  });
  revalidatePath(`/delivery/${id}`);
  docBack(id, doc, error ? (error.code === "23505" ? "This revision already has a review outcome." : plain(error.message)) : null, "Review recorded.");
}

export async function issueDocument(f: FormData) {
  const id = String(f.get("id")), doc = String(f.get("doc"));
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_doc_issues").insert({
    revision_id: String(f.get("revision_id")), document_id: doc, jrf_id: id,
    purpose: String(f.get("purpose") || ""), visibility: String(f.get("visibility") || ""),
    recipients: String(f.get("recipients") || "").trim(), transmittal_ref: String(f.get("transmittal_ref") || "").trim(),
  });
  revalidatePath(`/delivery/${id}`);
  revalidatePath(`/jrf/${id}`);
  docBack(id, doc, error ? (error.code === "23505" ? "This revision is already on that transmittal." : plain(error.message)) : null, "Document issued.");
}

// Programme, progress and the register. The database enforces who may do what.
const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").replace(/[,\s]/g, "");
  return s === "" ? null : Number(s);
};

export async function addMilestone(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_milestones").insert({
    jrf_id: id, name: String(f.get("name") || "").trim(), baseline_date: String(f.get("baseline_date") || ""),
    forecast_date: String(f.get("forecast_date") || "") || String(f.get("baseline_date") || ""),
  });
  revalidatePath(`/delivery/${id}`);
  back(id, "programme", error ? plain(error.message) : null, "Milestone added.");
}

export async function moveMilestone(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("delivery_milestones").update({
    forecast_date: String(f.get("forecast_date") || "") || null, actual_date: String(f.get("actual_date") || "") || null,
  }).eq("id", String(f.get("milestone"))).select("id");
  revalidatePath(`/delivery/${id}`);
  back(id, "programme", error ? plain(error.message) : data?.length ? null : "Not changed: you do not have permission.", "Milestone updated.");
}

export async function prepareUpdate(f: FormData) {
  const id = String(f.get("id"));
  const row = { pv: num(f.get("pv")), ev: num(f.get("ev")), ac: num(f.get("ac")), etc_bottom_up: num(f.get("etc_bottom_up")) };
  if ([row.pv, row.ev, row.ac].some((v) => v == null || !Number.isFinite(v)) || (row.etc_bottom_up != null && !Number.isFinite(row.etc_bottom_up)))
    back(id, "cost", "PV, EV and AC must be numbers in QAR.", "");
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("delivery_updates").insert({
    jrf_id: id, status_date: String(f.get("status_date") || ""), ...row,
    forecast_finish: String(f.get("forecast_finish") || "") || null, evidence: String(f.get("evidence") || "").trim(),
  }).select("id").single();
  revalidatePath(`/delivery/${id}`);
  if (error || !data) back(id, "cost", plain(error?.message ?? "Not saved."), "");
  redirect(`/delivery/${id}/publish/${data!.id}`);
}

export async function publishUpdate(f: FormData) {
  const id = String(f.get("id")), u = String(f.get("update"));
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("delivery_publish_update", { p_update: u });
  revalidatePath(`/delivery/${id}`);
  revalidatePath(`/jrf/${id}`);
  if (error) redirect(`/delivery/${id}/publish/${u}?error=${encodeURIComponent(plain(error.message))}`);
  back(id, "cost", null, "Update published to the shared JRF.");
}

export async function raiseItem(f: FormData) {
  const id = String(f.get("id"));
  const kind = String(f.get("kind") || "");
  const int = (k: string) => { const v = num(f.get(k)); return v == null ? null : Math.round(v); };
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_items").insert({
    jrf_id: id, kind, title: String(f.get("title") || "").trim(), detail: String(f.get("detail") || "").trim(),
    owner_id: String(f.get("owner_id") || "") || null, due_date: String(f.get("due_date") || "") || null,
    likelihood: kind === "risk" ? int("likelihood") : null, impact: kind === "risk" ? int("impact") : null,
    scope_change: kind === "change" && f.get("scope_change") === "on",
    days_impact: kind === "change" ? int("days_impact") : null, cost_impact: kind === "change" ? num(f.get("cost_impact")) : null,
    change_order: kind === "change" ? String(f.get("change_order") || "").trim() : "",
  });
  revalidatePath(`/delivery/${id}`);
  back(id, "raid", error ? plain(error.message) : null, "Entry added to the register.");
}

export async function closeItem(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("delivery_items").update({ status: "closed", closure_note: String(f.get("closure_note") || "").trim() })
    .eq("id", String(f.get("item"))).select("id");
  revalidatePath(`/delivery/${id}`);
  back(id, "raid", error ? plain(error.message) : data?.length ? null : "Not closed: you do not have permission.", "Entry closed.");
}

// Stage review and handover.
export async function addGateItem(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { error } = await supabase.from("delivery_gate_items").insert({
    jrf_id: id, stage: Number(f.get("stage")), item: String(f.get("item") || "").trim(), required: f.get("required") === "on",
  });
  revalidatePath(`/delivery/${id}`);
  back(id, "gates", error ? plain(error.message) : null, "Checklist item added.");
}

export async function recordEvidence(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("delivery_gate_items").update({
    evidence_issue_id: String(f.get("evidence_issue_id") || "") || null, evidence_note: String(f.get("evidence_note") || "").trim(),
  }).eq("id", String(f.get("item"))).select("id");
  revalidatePath(`/delivery/${id}`);
  back(id, "gates", error ? plain(error.message) : data?.length ? null : "Not recorded: you do not have permission.", "Evidence recorded.");
}

export async function recordStageFromWorkspace(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("lifecycle_events").insert({
    jrf_id: id, stage: Number(f.get("stage")), kind: String(f.get("kind")), occurred_on: String(f.get("occurred_on") || ""),
    owner: "HAI", reason: String(f.get("reason") || "").trim(), evidence: String(f.get("evidence") || "").trim(), actor_id: user!.id,
  });
  revalidatePath(`/delivery/${id}`);
  revalidatePath(`/jrf/${id}`);
  back(id, "gates", error ? (error.message.includes("row-level security") ? "Stages 3 to 5 are recorded by HAI while the project is active." : error.message) : null, "Stage recorded.");
}

export async function submitHandover(f: FormData) {
  const id = String(f.get("id"));
  const issues = f.getAll("issue").map(String);
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("delivery_submit_handover", { p_jrf: id, p_issues: issues, p_note: String(f.get("note") || "") });
  revalidatePath(`/delivery/${id}`);
  revalidatePath(`/jrf/${id}`);
  back(id, "gates", error ? plain(error.message) : null, "Handover package submitted. The request is now with the department head.");
}

export async function decideHandover(f: FormData) {
  const id = String(f.get("id"));
  const decision = String(f.get("decision") || "");
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("delivery_decide_handover", { p_package: String(f.get("package")), p_decision: decision, p_note: String(f.get("note") || "") });
  revalidatePath(`/jrf/${id}`);
  redirect(`/jrf/${id}?open=action&` + (error ? `error=${encodeURIComponent(plain(error.message))}` : `ok=${encodeURIComponent(decision === "accepted" ? "Handover accepted. The request is completed." : "Handover returned to HAI.")}`) + "#action");
}
