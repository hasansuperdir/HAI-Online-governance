import { date, dayTime, qarShort, ratio } from "@/lib/format";
import { stageName } from "@/lib/lifecycle";

export type Metrics = {
  can_see: boolean; requested: number | null; target_date?: string | null;
  baseline_version: number | null; bac: number | null; baseline_start: string | null; baseline_finish: string | null; pending_version: number | null;
  status_date: string | null; pv: number | null; ev: number | null; ac: number | null;
  spi: number | null; cpi: number | null; sv: number | null; cv: number | null;
  eac: number | null; eac_method: string | null; etc: number | null; vac: number | null;
  forecast_finish: string | null; actual_finish?: string | null; finish_delta_days: number | null; stale: boolean | null; report_version?: number | null;
};

function Tile({ label, value, why, tone, sub }: { label: string; value: string | null; why: string; tone?: "good" | "bad"; sub?: string }) {
  return (
    <div className={`tile ${tone ?? ""}`}>
      <span className="tile-l">{label}</span>
      {value != null ? <span className="tile-v">{value}</span> : <span className="tile-v tile-na" title={why}>n/a <small>{why}</small></span>}
      {sub && <span className="tile-s">{sub}</span>}
    </div>
  );
}

const tone = (r: number | null) => (r == null ? undefined : Number(r) >= 1 ? "good" : "bad");
const days = (d: number) => `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)} days`;

export default function StickyHeader(p: {
  jrfNo: string; projectCode: string | null; title: string; statusLabel: string; stage: number | null; stageNote: string;
  waitingFor: string; dueAt: string | null; overdue: boolean; closed: boolean; hasAction: boolean; returned: boolean; suspended: boolean;
  closedCovered?: boolean; contract?: { next: string; overdue: number } | null; m: Metrics | null; metricsError: boolean; eta: string | null; etaManual: boolean;
}) {
  const m = p.m;
  const base = m?.baseline_version != null;
  const reported = base && m?.status_date != null;
  const delta = m?.finish_delta_days ?? null;
  const finished = m?.actual_finish ?? null;

  let state = "";
  if (m?.can_see) {
    if (p.closedCovered) state = "No delivery: the work is covered by an existing LPO / contract";
    else if (reported) state = `Metrics as of ${date(m.status_date)}${m.report_version != null ? ` against baseline v${m.report_version}` : ""}${m.stale ? " (stale, over 35 days old)" : ""}${m.eac_method ? ` · EAC method: ${m.eac_method}` : ""}`;
    else if (base) state = `Baseline v${m.baseline_version} approved · Awaiting progress report${m.pending_version ? ` · v${m.pending_version} awaiting EMO approval` : ""}`;
    else if (m.pending_version) state = `Awaiting EMO baseline approval (v${m.pending_version})`;
    else state = "Awaiting approved baseline";
  }

  return (
    <header className="jrf-sticky" aria-label="Request summary">
      <div className="hs-row">
        <p className="hs-id">
          <strong>{p.jrfNo}</strong>{p.projectCode && <> · <strong>{p.projectCode}</strong></>} · <span className="hs-title">{p.title}</span>
        </p>
        <span className={`hs-status ${p.closed ? "closed" : p.returned || p.suspended ? "back" : ""}`}>{p.statusLabel}</span>
        {p.hasAction && <a className="btn hs-go" href="#action">Go to your action</a>}
      </div>
      <div className="hs-row hs-meta">
        {p.closedCovered ? <span><strong>Closed at Stage 2 · HAI feasibility</strong></span>
          : p.stage != null && <span><strong>{stageName(p.stage)}</strong>{p.stageNote ? ` · ${p.stageNote}` : ""}</span>}
        <span>{p.closed ? "Closed" : `With ${p.waitingFor}`}</span>
        {p.contract && <a href="#contracts" className={p.contract.overdue ? "overdue" : undefined}>{p.contract.next}{p.contract.overdue ? ` · ${p.contract.overdue} contract clock${p.contract.overdue === 1 ? "" : "s"} overdue` : ""}</a>}
        {!p.closed && p.dueAt && <span className={p.overdue ? "overdue" : ""}>{p.overdue ? "Overdue: was due " : "Response due "}{dayTime(p.dueAt)}</span>}
        {p.metricsError ? <span className="overdue">Metrics unavailable. <a href="">Retry</a></span>
          : m && !m.can_see ? <span className="muted">Cost figures are visible to HAI, EMO, Finance and the department head.</span>
          : state && <span className={m?.stale ? "overdue" : "muted"}>{state}</span>}
      </div>
      {!p.metricsError && m?.can_see && p.closedCovered && (
        <div className="tiles">
          <Tile label="Requested estimate" value={qarShort(m.requested)} why="Not entered" sub="Original request, not committed" />
          <Tile label="EAC" value={null} why="Covered by existing LPO" sub="No new cost committed" />
        </div>
      )}
      {!p.metricsError && m?.can_see && !base && !p.closedCovered && (
        <div className="tiles">
          <Tile label="Requested estimate" value={qarShort(m.requested)} why="Not entered" sub="From the request, not a baseline" />
          <Tile label="Target date" value={m.target_date ? date(m.target_date) : null} why="Not entered" sub="From the Job Request Form" />
          <Tile label="Programme ETA" value={p.eta ? date(p.eta) : null} why="Not planned yet" sub={p.etaManual ? "Forecast, set by HAI" : "Forecast"} />
        </div>
      )}
      {!p.metricsError && m?.can_see && base && (
        <div className="tiles">
          <Tile label={finished ? "Actual finish" : "Forecast finish"} value={finished ? date(finished) : m.forecast_finish ? date(m.forecast_finish) : null}
            why={reported ? "Not reported" : "Awaiting progress report"} tone={delta == null ? undefined : delta > 0 ? "bad" : "good"}
            sub={delta != null ? `${days(delta)} vs baseline ${date(m.baseline_finish)}` : `Baseline ${date(m.baseline_finish)}`} />
          <Tile label="EAC" value={reported ? qarShort(m.eac) : null} why={reported ? "Needs AC above zero or a HAI forecast ETC" : "Awaiting progress report"}
            sub={reported && m.vac != null ? `VAC ${qarShort(m.vac)} · BAC ${qarShort(m.bac)}` : `BAC ${qarShort(m.bac)}`}
            tone={m.vac == null ? undefined : Number(m.vac) < 0 ? "bad" : "good"} />
          <Tile label="ETC" value={reported ? qarShort(m.etc) : null} why={reported ? "EAC not available" : "Awaiting progress report"}
            sub={reported ? `${m.eac_method?.includes("HAI") ? "HAI forecast · " : ""}AC ${qarShort(m.ac)}` : undefined} />
          <Tile label="SPI" value={reported ? ratio(m.spi) : null} why={reported ? "PV is zero" : "Awaiting progress report"} tone={tone(m.spi)} sub={reported ? `SV ${qarShort(m.sv)}` : undefined} />
          <Tile label="CPI" value={reported ? ratio(m.cpi) : null} why={reported ? "AC is zero" : "Awaiting progress report"} tone={tone(m.cpi)} sub={reported ? `CV ${qarShort(m.cv)}` : undefined} />
          <Tile label="EV" value={reported ? qarShort(m.ev) : null} why="Awaiting progress report" sub={reported ? `PV ${qarShort(m.pv)}` : undefined} />
        </div>
      )}
    </header>
  );
}
