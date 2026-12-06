import { useEffect, useState, type ReactNode } from "react";
import { api, type ApiError } from "./api";
import { useApp, useSubmit } from "./app-context";
import { fromApi, plain, shiftDays, today } from "./money";
import { query, usePeriod } from "./Period";
import { ACCOUNTS, Back, BigMoney, Field, Form, Money, Num, Sheet, copyText } from "./ui";

export type Profit = {
  sales: string; cost: string; gross_profit: string; expenses: string; net_profit: string; stock_differences: string; cash_differences: string;
  drawings: string; collected: string; collected_by: Record<string, string>; paid_to_suppliers: string; expenses_by: { category: string; total: string }[];
};
type Best = { name: string; quantity: number; sales: string; profit: string };
type Debt = { party: string; name: string; phone: string | null; oldest: string; total: string; buckets: string[] };
type Closing = { through: string | null; history: { id: string; through: string | null; created_by: string; created_at: string }[] };
const AGES = ["حتى 30 يوماً", "31 إلى 60", "61 إلى 90", "أكثر من 90"];

export function Reports({ nav }: { nav: ReactNode }) {
  const { version, go, toast } = useApp();
  const { start, end, label, pick } = usePeriod("month");
  const [profit, setProfit] = useState<Profit | null>(null);
  const [best, setBest] = useState<Best[] | null>(null);
  const [by, setBy] = useState<"product" | "brand">("product");
  const [all, setAll] = useState(false);
  const [closing, setClosing] = useState<Closing | null>(null);
  const [sheet, setSheet] = useState(false);
  const [error, setError] = useState("");
  const range = query({ start, end });
  const fail = (e: ApiError) => setError(e.message);
  useEffect(() => {
    let live = true;
    api<Profit>("reports/profit/" + range).then((p) => { if (live) { setProfit(p); setError(""); } }, (e) => live && fail(e));
    return () => { live = false; };
  }, [range, version]);
  useEffect(() => {
    let live = true;
    api<Best[]>("reports/products/" + query({ start, end, by })).then((b) => live && setBest(b), (e) => live && fail(e));
    return () => { live = false; };
  }, [start, end, by, version]);
  useEffect(() => { let live = true; api<Closing>("closings/").then((c) => live && setClosing(c), (e) => live && fail(e)); return () => { live = false; }; }, [version]);
  const m = (value?: string) => fromApi(value);
  const net = m(profit?.net_profit), sales = m(profit?.sales);
  const summary = profit && [`تقرير ${label}`, `المبيعات: ${plain(sales)}`, `المحصّل: ${plain(m(profit.collected))}`, `المصاريف: ${plain(m(profit.expenses))}`, `${net < 0 ? "الخسارة" : "الربح الصافي"}: ${plain(Math.abs(net))} د.ل`].join("\n");
  // How the profit is made, in the order it is worked out: sales less what they cost, then the rest.
  const steps: [string, number, string?][] = profit ? [
    ["المبيعات", sales], ["تكلفة البضاعة المباعة", -m(profit.cost)], ["ربح البيع", m(profit.gross_profit), "sub"],
    ["فروق الجرد وتصحيح الأسعار", m(profit.stock_differences)], ["فروق الدرج", m(profit.cash_differences)], ["المصاريف", -m(profit.expenses)],
    [net < 0 ? "صافي الخسارة" : "صافي الربح", net, "end"],
  ] : [];
  return <div className="app solo">{nav}<main className="main"><div className="wrap">
    <div className="top"><div className="inline"><span className="show"><Back onClick={() => go("home")} /></span><h1>الأرباح والتقارير</h1></div>{summary && <button className="chip" onClick={() => void copyText(summary, toast)}>انسخ للواتساب</button>}</div>
    <div className="bal">{pick}</div>
    {error && <p className="warn">{error}</p>}
    {profit && <div className="sum three"><div>المبيعات<BigMoney m={sales} /></div><div>المحصّل<BigMoney m={m(profit.collected)} /></div>
      <div>{net < 0 ? "الخسارة" : "الربح الصافي"}<span className={net < 0 ? "bad" : "good"}><BigMoney m={Math.abs(net)} /></span>{sales > 0 && <span className="sm mute"><span className="n">{(100 * net / sales).toFixed(1)}%</span> من المبيعات</span>}</div></div>}
    <div className="two"><section>
      {profit && <><h2>كيف جاء الربح</h2><dl className="bal facts steps">{steps.map(([name, value, kind]) => <div key={name} className={kind}><dt>{name}</dt><dd className={kind === "end" ? (value < 0 ? "bad" : "good") : ""}>{!kind && value > 0 && name !== "المبيعات" ? "+ " : ""}<Money m={value} /></dd></div>)}</dl>
        <h2>خارج الربح</h2><dl className="bal facts"><div><dt>مصروفك الشخصي (سحب)</dt><dd><Money m={m(profit.drawings)} /></dd></div><div><dt>دفعت للموردين</dt><dd><Money m={m(profit.paid_to_suppliers)} /></dd></div></dl>
        <h2>المحصّل حسب الطريقة</h2><dl className="bal facts">{ACCOUNTS.map(([k, name]) => <div key={k}><dt>{name}</dt><dd><Money m={m(profit.collected_by[k])} /></dd></div>)}</dl>
        {profit.expenses_by.length > 0 && <><h2>المصاريف حسب النوع</h2><dl className="bal facts">{profit.expenses_by.map((x) => <div key={x.category}><dt>{x.category}</dt><dd><Money m={m(x.total)} /></dd></div>)}</dl></>}</>}
    </section><section>
      <h2>الأكثر بيعاً</h2><div className="seg">{(["product", "brand"] as const).map((k) => <button key={k} aria-pressed={by === k} onClick={() => { setBy(k); setAll(false); }}>{k === "product" ? "بالمنتج" : "بالشركة"}</button>)}</div>
      <div className="list">{best?.slice(0, all ? undefined : 8).map((b) => <div key={b.name} className="li short"><span className="g"><b><bdi>{b.name}</bdi></b><span className="sm mute">{by === "product" && <><Num v={b.quantity} /> قطعة، </>}ربح <Money m={m(b.profit)} /></span></span><span className="amt"><Money m={m(b.sales)} /></span></div>)}{best?.length === 0 && <p className="li mute">لا مبيعات في هذه الفترة.</p>}</div>
      {!all && (best?.length ?? 0) > 8 && <button className="btn" onClick={() => setAll(true)}>اعرض الكل ({best!.length})</button>}
    </section></div>
    <Ageing />
    <h2>إقفال الشهر</h2><div className="bal"><p>{closing?.through ? <>الحسابات مقفلة حتى <b className="n">{closing.through}</b>. لا أحد يضيف أو يلغي شيئاً قبل ذلك.</> : "لا شيء مقفل. بعد مراجعة الشهر، أقفله حتى لا تتغير أرقامه."}</p>
      <button className="btn" disabled={!closing} onClick={() => setSheet(true)}>{closing?.through ? "غيّر الإقفال" : "أقفل شهراً"}</button>
      {closing?.history.slice(0, 3).map((h) => <p key={h.id} className="sm mute">{h.through ? <>أُقفل حتى <span className="n">{h.through}</span></> : "فُتحت الحسابات"}، {h.created_by}، <span className="n">{h.created_at.slice(0, 10)}</span></p>)}</div>
  </div></main>{sheet && <CloseSheet now={closing!.through} onClose={() => setSheet(false)} />}</div>;
}

function CloseSheet({ now, onClose }: { now: string | null; onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, error, setError } = useSubmit();
  const [date, setDate] = useState(shiftDays(today().slice(0, 8) + "01", -1));
  const save = (through: string | null) => void send("closings/", { through }, () => { toast(through ? "أُقفلت الحسابات" : "فُتحت الحسابات"); onClose(); });
  return <Sheet title="إقفال الشهر" onClose={onClose} locked={busy}><Form error={error} busy={busy} button="أقفل" onSubmit={() => (date ? save(date) : setError("اختر التاريخ."))}>
    <p className="mute">كل ما تاريخه في هذا اليوم أو قبله لا يُضاف إليه ولا يُلغى منه. تصحيح القديم يكون بمرتجع بتاريخ اليوم.</p>
    <Field label="أقفل حتى آخر يوم" type="date" value={date} set={setDate} max={shiftDays(today(), -1)} />
    {now && <button type="button" className="btn give" onClick={() => save(null)}>افتح الحسابات كلها</button>}</Form></Sheet>;
}

function Ageing() {
  const { version, toast, parties, openParty } = useApp();
  const [side, setSide] = useState<"us" | "them">("us");
  const [rows, setRows] = useState<Debt[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api<Debt[]>("reports/ageing/?side=" + side).then((r) => { if (live) { setRows(r); setError(""); } }, (e: ApiError) => live && setError(e.message));
    return () => { live = false; };
  }, [side, version]);
  const sums = AGES.map((_, i) => rows?.reduce((t, r) => t + fromApi(r.buckets[i]), 0) ?? 0);
  const text = ["الديون " + (side === "us" ? "لنا" : "علينا"), ...(rows ?? []).map((r) => `${r.name}: ${plain(fromApi(r.total))} د.ل (أقدمها ${r.oldest})`)].join("\n");
  return <><div className="top"><h2>أعمار الديون</h2>{!!rows?.length && <button className="chip" onClick={() => void copyText(text, toast)}>انسخ القائمة</button>}</div>
    <div className="seg">{([["us", "لنا عند الناس"], ["them", "علينا للموردين"]] as const).map(([k, t]) => <button key={k} aria-pressed={side === k} onClick={() => { setSide(k); setRows(null); }}>{t}</button>)}</div>
    {error && <p className="warn">{error}</p>}
    {!!rows?.length && <div className="sum four">{AGES.map((name, i) => <div key={name}><span className="sm mute">{name}</span><span className={i > 1 && sums[i] ? "bad" : ""}><BigMoney m={sums[i]} /></span></div>)}</div>}
    <div className="list">{rows?.map((r) => { const worst = r.buckets.reduce((w, b, i) => (fromApi(b) ? i : w), 0); return (
      <button key={r.party} className="li" onClick={() => openParty(r.party, parties.find((p) => p.id === r.party))}><span className="av">{r.name[0]}</span><span className="g"><b>{r.name}</b><span className="sm mute">أقدمها <span className="n">{r.oldest}</span>{r.phone && <>، <bdi dir="ltr">{r.phone}</bdi></>}</span></span>
        <span className="end fix"><span className="amt"><Money m={fromApi(r.total)} /></span><span className={"badge " + ["paid", "partial", "unpaid", "unpaid"][worst]}>{AGES[worst]}</span></span></button>); })}
      {rows?.length === 0 && <p className="li mute">لا ديون مفتوحة.</p>}</div></>;
}
