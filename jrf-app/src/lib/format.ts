// One place for dates and money, always in Doha time.
const TZ = "Asia/Qatar";

export const day = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: TZ }) : "";

export const dayTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ }) + " Doha" : "";

// Plain calendar dates (no time part) are shown as stored, without shifting.
export const date = (d: string | null | undefined) =>
  d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "";

export const isOverdue = (d: string | null | undefined) => Boolean(d && new Date(d).getTime() < Date.now());

export const qar = (n: number | string | null | undefined) =>
  n == null || n === "" ? "" : `QAR ${Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;

// Compact money for the header tiles: QAR 1.13m, QAR 507k.
export const qarShort = (n: number | string | null | undefined) => {
  if (n == null || n === "") return null;
  const v = Number(n);
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(2)}m` : a >= 1e4 ? `${Math.round(a / 1e3)}k` : a.toLocaleString("en-GB", { maximumFractionDigits: 0 });
  return `${v < 0 ? "−" : ""}QAR ${s}`;
};

export const ratio = (n: number | string | null | undefined) => (n == null ? null : Number(n).toFixed(2));
