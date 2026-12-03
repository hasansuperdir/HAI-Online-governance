import { date, dayTime, qarShort, ratio } from "@/lib/format";

export type Metrics = {
  can_see: boolean; requested: number | null;
  baseline_version: number | null; bac: number | null; baseline_start: string | null; baseline_finish: string | null; pending_version: number | null;
  status_date: string | null; pv: number | null; ev: number | null; ac: number | null;
  spi: number | null; cpi: number | null; sv: number | null; cv: number | null;
  eac: number | null; eac_method: string | null; etc: number | null; vac: number | null;
  forecast_finish: string | null; finish_delta_days: number | null; stale: boolean | null;
};

function Tile({ label, value, why, tone, sub }: { label: string; value: string | null; why: string; tone?: "good" | "bad"; sub?: string }) {
  return (
    <div className={`tile ${tone ?? ""}`}>
      <span className="tile-l">{label}</span>
      {value != null ? <span className="tile-v">{value}</span> : <span className="tile-v tile-na" title={why}>— <small>{why}</small></span>}
      {sub && <span className="tile-s">{sub}</span>}
    </div>
  );
}

const tone = (r: number | null) => (r == null ? undefined : r >= 1 ? "good" : "bad");

export default function StickyHeader(p: {
  jrfNo: string; projectCode: string | null; title: string; statusLabel: string; ribaStage: number | null;
  waitingFor: string; dueAt: string | null; overdue: boolean; closed: boolean; hasAction: boolean; returned: boolean; suspended: boolean;
  m: Metrics | null;
}) {
  const m = p.m;
  const base = m?.baseline_version != null;
  const reported = base && m?.status_date != null;
  const noReport = base ? "No progress report yet" : "Baseline pending";
  const delta = m?.finish_delta_days;
  return (
    <header className="jrf-sticky" aria-label="Request summary">
      <div className="hs-row">
        <p className="hs-id">
          <strong>{p.jrfNo}</strong>{p.projectCode && <> · <strong>{p.projectCode}</strong></>} · <span className="hs-title">{p.title}</span>
        </p>
        <span className={`hs-status ${p.closed ? "closed" : p.returned || p.suspended ? "back" : ""}`}>
          {p.statusLabel}{p.ribaStage != null && ` · RIBA ${p.ribaStage}`}
        </span>
        {p.hasAction && <a className="btn hs-go" href="#action">Go to your action</a>}
      </div>
      <div className="hs-row hs-meta">
        <span>{p.closed ? "Closed" : `With ${p.waitingFor}`}</span>
        {!p.closed && p.dueAt && <span className={p.overdue ? "overdue" : ""}>{p.overdue ? "Overdue: was due " : "Response due "}{dayTime(p.dueAt)}</span>}
        {m?.can_see && <span className={m.stale ? "overdue" : "muted"}>
          {reported ? `Metrics as of ${date(m.status_date)}${m.stale ? " (stale, over 35 days)" : ""}` : base ? `Baseline v${m.baseline_version} approved, no progress report yet` : m.pending_version ? `Baseline v${m.pending_version} waiting for EMO approval` : "Baseline pending"}
          {reported && m.eac_method ? ` · EAC method: ${m.eac_method}` : ""}
        </span>}
      </div>
      {m?.can_see && (
        <div className="tiles">
          <Tile label="Forecast finish" value={m.forecast_finish ? date(m.forecast_finish) : base ? null : null}
            why={base ? "No forecast reported" : "Baseline pending"} tone={delta == null ? undefined : delta > 0 ? "bad" : "good"}
            sub={delta != null ? `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${Math.abs(delta)} days vs ${date(m.baseline_finish)}` : base ? `Baseline ${date(m.baseline_finish)}` : undefined} />
          <Tile label="EAC" value={reported ? qarShort(m.eac) : null} why={reported ? "CPI not available" : noReport}
            sub={reported && m.vac != null ? `VAC ${qarShort(m.vac)}` : base ? `BAC ${qarShort(m.bac)}` : m.requested != null ? `Requested estimate ${qarShort(m.requested)}` : undefined}
            tone={m.vac == null ? undefined : m.vac < 0 ? "bad" : "good"} />
          <Tile label="ETC" value={reported ? qarShort(m.etc) : null} why={reported ? "CPI not available" : noReport} sub={reported ? `AC ${qarShort(m.ac)}` : undefined} />
          <Tile label="SPI" value={reported ? ratio(m.spi) : null} why={reported ? "PV is zero" : noReport} tone={tone(m.spi)} sub={reported ? `SV ${qarShort(m.sv)}` : undefined} />
          <Tile label="CPI" value={reported ? ratio(m.cpi) : null} why={reported ? "AC is zero" : noReport} tone={tone(m.cpi)} sub={reported ? `CV ${qarShort(m.cv)}` : undefined} />
          <Tile label="EV" value={reported ? qarShort(m.ev) : null} why={noReport} sub={reported ? `PV ${qarShort(m.pv)}` : undefined} />
        </div>
      )}
    </header>
  );
}
