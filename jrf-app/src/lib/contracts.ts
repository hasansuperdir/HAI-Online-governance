import type { SupabaseClient } from "@supabase/supabase-js";

export type Deadline = {
  event_id: string; contract_id: string; event_key: string; event_description: string; scope: string; scope_ref: string;
  issued_at: string | null; received_at: string | null; awareness_at: string | null; starts_at: string; starts_from: string;
  rule_id: string; clause: string; topic: string; action: string; responsible: string; clock_type: string; deemed_outcome: string; pdf_pages: string;
  candidate_id: string; duration: number; unit: string; source: string; due_at: string;
  decided_candidate: string | null; decision_version: number | null; signed_reference: string | null; contract_status: string;
  firm: boolean; conflicting: boolean; earliest_for_rule: boolean; parallel_clocks: boolean;
};
export type Closure = { event_id: string; rule_id: string; outcome: string; evidence: string; closed_at: string };
export type Clock = { key: string; rows: Deadline[]; lead: Deadline; closure?: Closure };

// One clock per event and rule. The lead row is the firm date when there is one, else the earliest candidate.
export async function loadClocks(supabase: SupabaseClient, contractIds: string[]) {
  if (!contractIds.length) return { clocks: [] as Clock[], error: null as string | null };
  const [{ data, error }, { data: closed }] = await Promise.all([
    supabase.from("delivery_deadlines").select("*").in("contract_id", contractIds).order("due_at"),
    supabase.from("delivery_deadline_closures").select("event_id, rule_id, outcome, evidence, closed_at"),
  ]);
  const map = new Map<string, Deadline[]>();
  for (const r of (data ?? []) as Deadline[]) {
    const k = `${r.event_id}:${r.rule_id}`;
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  const clocks = [...map.entries()].map(([key, rows]) => ({
    key, rows, lead: rows.find((r) => r.firm) ?? rows.find((r) => r.earliest_for_rule) ?? rows[0],
    closure: ((closed ?? []) as Closure[]).find((c) => `${c.event_id}:${c.rule_id}` === key),
  }));
  return { clocks, error: error?.message ?? null };
}

export function clockSummary(clocks: Clock[]) {
  const now = Date.now();
  const open = clocks.filter((c) => !c.closure);
  const overdue = open.filter((c) => new Date(c.lead.due_at).getTime() < now);
  const next = open.filter((c) => new Date(c.lead.due_at).getTime() >= now).sort((a, b) => a.lead.due_at.localeCompare(b.lead.due_at))[0];
  return { open: open.length, overdue: overdue.length, next };
}
