/** Money is whole dirhams (1 dinar = 1000) so the browser never adds decimals as floats. */
export type Mills = number;

const ARABIC = "٠١٢٣٤٥٦٧٨٩";

export function latinDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => String(ARABIC.indexOf(d))).replace(/٫/g, ".");
}

/** What a person typed. null when it is not an amount. */
export function parseMoney(text: string): Mills | null {
  const clean = latinDigits(text).replace(/[,٬\s]/g, "");
  return /^\d{1,9}(\.\d{1,3})?$/.test(clean) ? Math.round(Number(clean) * 1000) : null;
}

export function parseCount(text: string): number | null {
  const clean = latinDigits(text).trim();
  return /^\d{1,7}$/.test(clean) ? Number(clean) : null;
}

export const fromApi = (value: string | number | null | undefined): Mills => Math.round(Number(value ?? 0) * 1000);
export const toApi = (mills: Mills): string => (mills / 1000).toFixed(3);
export const plain = (mills: Mills): string =>
  (mills / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 });
export const editable = (value: string | null): string => (value ? String(Number(value)) : "");

export function normalizeName(name: string): string {
  return name.replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .trim().replace(/\s+/g, " ").toLowerCase();
}

export function shiftDays(date: string, by: number): string {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}
export const today = (): string => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Tripoli" });

export type PeriodKey = "day" | "yesterday" | "week" | "d30" | "month" | "last" | "all" | "custom";
export type Range = { start: string; end: string };

export function rangeOf(key: PeriodKey, now = today()): Range {
  const first = now.slice(0, 8) + "01", lastEnd = shiftDays(first, -1);
  return {
    day: { start: now, end: now }, yesterday: { start: shiftDays(now, -1), end: shiftDays(now, -1) },
    week: { start: shiftDays(now, -6), end: now }, d30: { start: shiftDays(now, -29), end: now }, month: { start: first, end: now },
    last: { start: lastEnd.slice(0, 8) + "01", end: lastEnd }, all: { start: "", end: "" }, custom: { start: "", end: "" },
  }[key];
}

