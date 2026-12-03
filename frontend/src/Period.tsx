import { useState } from "react";
import { rangeOf, today, type PeriodKey, type Range } from "./money";
import { Choice, Field } from "./ui";

const NAMES: Record<PeriodKey, string> = { day: "اليوم", yesterday: "أمس", week: "آخر 7 أيام", month: "هذا الشهر", last: "الشهر الماضي", all: "كل المدة", custom: "من تاريخ إلى تاريخ" };
export function usePeriod(initial: PeriodKey) {
  const [key, setKey] = useState<PeriodKey>(initial);
  const [custom, setCustom] = useState<Range>({ start: "", end: "" });
  const range = key === "custom" ? custom : rangeOf(key);
  const pick = <>
    <Choice label="الفترة" value={key} set={(v) => { setCustom(range); setKey(v as PeriodKey); }} options={Object.entries(NAMES)} />
    {key === "custom" && <div className="pair"><Field label="من" type="date" value={custom.start} set={(start) => setCustom({ ...custom, start })} max={today()} />
      <Field label="إلى" type="date" value={custom.end} set={(end) => setCustom({ ...custom, end })} max={today()} /></div>}</>;
  const label = key === "custom" ? `من ${range.start || "البداية"} إلى ${range.end || "اليوم"}` : NAMES[key];
  return { ...range, label, pick };
}

/** Only what was chosen, ready for a URL. */
export const query = (values: Record<string, string>): string => {
  const text = new URLSearchParams(Object.entries(values).filter(([, v]) => v)).toString();
  return text && "?" + text;
};
