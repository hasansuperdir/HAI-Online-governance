"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

const money = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").replace(/[,\s]/g, "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const back = (id: string, error?: string, ok?: string) =>
  redirect(`/jrf/${id}?` + (error ? `error=${encodeURIComponent(error)}` : `ok=${encodeURIComponent(ok ?? "Saved")}`) + "&open=controls#controls");

export async function addBaseline(f: FormData) {
  const id = String(f.get("id"));
  const bac = money(f.get("bac"));
  if (bac == null || Number.isNaN(bac) || bac <= 0) back(id, "BAC must be a number above zero.");
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("project_baselines").insert({
    jrf_id: id, bac, baseline_start: String(f.get("baseline_start") || ""), baseline_finish: String(f.get("baseline_finish") || ""),
    reason: String(f.get("reason") || "").trim(), entered_by: user!.id, version: 0,
  });
  revalidatePath(`/jrf/${id}`);
  back(id, error?.message, "Baseline entered. EMO must approve it before metrics use it.");
}

export async function approveBaseline(f: FormData) {
  const id = String(f.get("id"));
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("approve_baseline", { p_baseline: String(f.get("baseline")) });
  revalidatePath(`/jrf/${id}`);
  back(id, error?.message, "Baseline approved.");
}

export async function addReport(f: FormData) {
  const id = String(f.get("id"));
  const pv = money(f.get("pv")), ev = money(f.get("ev")), ac = money(f.get("ac")), etc = money(f.get("etc_bottom_up"));
  for (const [k, v] of [["PV", pv], ["EV", ev], ["AC", ac]] as const) {
    if (v == null || Number.isNaN(v) || v < 0) back(id, `${k} must be zero or a positive number.`);
  }
  if (etc != null && (Number.isNaN(etc) || etc < 0)) back(id, "ETC must be zero or a positive number, or left empty.");
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("progress_reports").insert({
    jrf_id: id, status_date: String(f.get("status_date") || ""), pv, ev, ac, etc_bottom_up: etc,
    forecast_finish: String(f.get("forecast_finish") || "") || null, evidence: String(f.get("evidence") || "").trim(), entered_by: user!.id,
  });
  revalidatePath(`/jrf/${id}`);
  back(id, error?.message, "Progress report saved.");
}
