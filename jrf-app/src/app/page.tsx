import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { STATUS_LABEL, PRIORITY_LABEL, type Status } from "@/lib/workflow";

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default async function Home() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const [{ data: tasks }, { data: mine }] = await Promise.all([
    supabase.from("my_tasks").select("id, jrf_id, jrf_no, project_code, jrf_title, priority, title, due_at").order("due_at"),
    supabase.from("jrf_overview").select("id, jrf_no, project_code, title, status, eta, eta_is_manual").eq("originator_id", user!.id).order("created_at", { ascending: false }),
  ]);
  const now = Date.now();
  return (
    <>
      <h1>My work</h1>
      <section className="card">
        <h2>Waiting for me</h2>
        {!tasks?.length ? <p className="muted">Nothing is waiting for you.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Request</th><th>What is asked</th><th>Priority</th><th>Respond by</th></tr></thead>
            <tbody>{tasks.map((t) => (
              <tr key={t.id}>
                <td><Link href={`/jrf/${t.jrf_id}`}>{t.project_code ? `${t.project_code} / ` : ""}{t.jrf_no}</Link><div className="muted">{t.jrf_title}</div></td>
                <td>{t.title}</td>
                <td><span className={`pill prio-${t.priority}`}>{PRIORITY_LABEL[t.priority as keyof typeof PRIORITY_LABEL]}</span></td>
                <td className={new Date(t.due_at).getTime() < now ? "overdue" : ""}>{fmt(t.due_at)}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </section>
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between" }}><h2>Requests I raised</h2><Link className="btn" href="/jrf/new">New request</Link></div>
        {!mine?.length ? <p className="muted">You have not raised a request yet.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Number</th><th>Title</th><th>Where it is</th><th>Estimated finish</th></tr></thead>
            <tbody>{mine.map((j) => (
              <tr key={j.id}>
                <td><Link href={`/jrf/${j.id}`}>{j.project_code ?? j.jrf_no}</Link></td>
                <td>{j.title}</td>
                <td>{STATUS_LABEL[j.status as Status]}</td>
                <td className={j.eta_is_manual ? "manual" : ""}>{fmt(j.eta)}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </section>
    </>
  );
}
