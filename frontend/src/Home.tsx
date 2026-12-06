import { useEffect, useState, type ReactNode } from "react";
import { api, setCsrf, type ApiError, type Doc, type DocPage as Page, type Position } from "./api";
import { useApp, usePosition, useSubmit } from "./app-context";
import { fromApi, parseMoney, today, toApi } from "./money";
import { ReceiptSheet } from "./Receipt";
import type { Profit } from "./Reports";
import { DocRow } from "./Invoices";
import { BigMoney, Can, Choice, Field, Form, Icon, Money, Num, ProductName, PLACES, Sheet, WhenField, shortOf, useCheck } from "./ui";

const MOVES = { expenses: "مصروف", drawings: "سحب شخصي", capital: "إيداع" } as const;
type Move = keyof typeof MOVES;
const PERIODS = { day: "اليوم", month: "هذا الشهر", all: "منذ البداية" } as const;
const QUICK = [
  ["sell", "بيع جديد", "sell"], ["purchases", "مشتريات", "purchases"], ["stock", "المنتجات", "box"],
  ["accounts", "الديون", "wallet"], ["invoices", "المبيعات", "invoices"], ["reports", "الأرباح", "reports"],
] as const;

/** The first screen: how the shop is doing, and one tap to everything. */
export function Home({ nav }: { nav: ReactNode }) {
  const { owner, me, products, parties, version, openDoc, openParty, go } = useApp();
  const position = usePosition();
  const [profit, setProfit] = useState<Profit | null>(null);
  const [period, setPeriod] = useState<keyof typeof PERIODS>("day");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [more, setMore] = useState(0);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<"" | Move | "receipt" | "transfer" | "close" | "password" | "me">("");
  useEffect(() => {
    let live = true;
    const start = period === "day" ? today() : period === "month" ? today().slice(0, 8) + "01" : "";
    Promise.all([
      owner ? api<Profit>("reports/profit/" + (start && `?start=${start}`)) : null,
      api<Page>("documents/"),
    ]).then(([pro, page]) => { if (live) { setProfit(pro); setDocs(page!.results); setMore(page!.next ? 2 : 0); setError(""); } },
      (e: ApiError) => live && setError(e.message));
    return () => { live = false; };
  }, [owner, period, version]);
  async function loadMore() {
    try {
      const page = await api<Page>(`documents/?page=${more}`);
      setDocs((old) => [...old, ...page.results.filter((d) => !old.some((o) => o.id === d.id))]);
      setMore(page.next ? more + 1 : 0);
    } catch (e) { setError((e as ApiError).message); }
  }
  async function logout() {
    try { await api("logout/", "POST"); } catch { /* the check below tells the truth */ }
    try { sessionStorage.removeItem("cart"); } catch { /* private window */ }
    setCsrf(""); window.dispatchEvent(new Event("check-session"));
  }
  const active = products.filter((p) => p.is_active);
  const due = parties.filter((p) => fromApi(p.balance) > 0).sort((a, b) => fromApi(b.balance) - fromApi(a.balance)).slice(0, 5);
  const low = active.filter((p) => p.stock <= p.low_stock_at).sort((a, b) => a.stock - b.stock);
  const owed = fromApi(position?.owed_to_us), owe = fromApi(position?.we_owe), net = fromApi(profit?.net_profit);
  // Money taken with a sale is part of that sale: listing it again as a receipt says it twice.
  const recent = docs.filter((d) => !(d.kind === "receipt" && d.source && !d.notes && docs.some((x) => x.id === d.source)));
  return (
    <div className="app solo">
      {nav}
      <main className="main"><div className="wrap">
        <div className="top"><div><h1>الرئيسية</h1><p className="sm mute">نظرة على البيع والمال</p></div>
          <button className="me" aria-label="حسابي" onClick={() => setSheet("me")}>{me.username[0]?.toUpperCase()}</button></div>
        {error && <p className="warn">{error}</p>}
        {owner && <div className="seg" role="group" aria-label="الفترة">{(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((k) => <button key={k} aria-pressed={period === k} onClick={() => setPeriod(k)}>{PERIODS[k]}</button>)}</div>}
        {owner && <div className="cards">
          <button className="card dark" onClick={() => go("invoices")}><span>المبيعات {PERIODS[period]}</span><BigMoney m={fromApi(profit?.sales)} /><span className="sm">المحصّل <Money m={fromApi(profit?.collected)} /></span></button>
          <button className="card gold" onClick={() => go("reports")}><span>{net < 0 ? "الخسارة" : "صافي الربح"}</span><span className={net < 0 ? "bad" : ""}><BigMoney m={Math.abs(net)} /></span>{profit && <span className={"sm " + (net > 0 ? "good" : net < 0 ? "bad" : "mute")}>{net > 0 ? "ربح" : net < 0 ? "خسارة" : "لا ربح بعد"}</span>}</button>
          <button className="card blue" onClick={() => go("stock")}><span>قيمة البضاعة</span><BigMoney m={fromApi(position?.stock_value)} /><span className="sm mute">بسعر الشراء</span></button>
          <button className="card red" onClick={() => go("accounts")}><span>ديون الزبائن</span><span className="bad"><BigMoney m={owed} /></span><span className="sm mute">{owed > 0 ? "تحتاج متابعة" : "لا ديون"}</span></button>
        </div>}
        <section className="box-card"><h2><Icon name="home" />الإدارة السريعة</h2>
          <div className="quick">{QUICK.filter(([view]) => owner || view === "sell" || view === "invoices" || view === "accounts").map(([view, name, icon]) => <button key={view} onClick={() => go(view)}><Icon name={icon} />{name}</button>)}</div></section>
        <div className="two">
          <section>
            {owner && position && <div className="cash"><div><p>في الدرج الآن</p><BigMoney m={fromApi(position.cash.cash)} /></div>
              <div className="row"><p>المصرف <Money m={fromApi(position.cash.bank)} /></p><p>البطاقة <Money m={fromApi(position.cash.card)} /></p></div>
              <div className="pair three"><button onClick={() => setSheet("receipt")}>قبض من زبون</button>{(Object.keys(MOVES) as Move[]).map((k) => <button key={k} onClick={() => setSheet(k)}>{MOVES[k]}</button>)}<button onClick={() => setSheet("transfer")}>نقل مال</button><button onClick={() => setSheet("close")}>عدّ الدرج</button></div></div>}
            {!owner && <button className="btn gold" onClick={() => setSheet("receipt")}>إيصال قبض</button>}
            {owner && <section className="box-card"><h2>حالة المحل</h2><dl className="facts">
              <div><dt>الأصناف</dt><dd><Num v={active.length} /></dd></div>
              <div><dt>الزبائن</dt><dd><Num v={parties.filter((p) => p.is_customer && p.is_active).length} /></dd></div>
              <div><dt>أصناف قاربت على النفاد</dt><dd className={low.length ? "bad" : ""}><Num v={low.length} /></dd></div>
              <div><dt>علينا للموردين</dt><dd className={owe ? "bad" : ""}><Money m={owe} /></dd></div></dl></section>}
          </section>
          <section>
            {owner && <><h2>حصّل من</h2><div className="list">{due.map((p) => <button key={p.id} className="li" onClick={() => openParty(p.id)}><span className="av">{p.name[0]}</span><span className="g"><b>{p.name}</b><span className="sm mute n">{p.last_date}</span></span><span className="amt good"><Money m={fromApi(p.balance)} /></span></button>)}{!due.length && <p className="li mute">لا ديون لك عند أحد.</p>}</div>
              <h2>اطلب من المورد</h2><div className="list">{low.slice(0, 6).map((p) => <button key={p.id} className="li" onClick={() => go("stock")}><Can p={p} /><span className="g"><b><ProductName name={p.title} grade={p.grade} /></b><span className="sm bad">باقي <Num v={p.stock} /> {p.unit}</span></span></button>)}{!low.length && <p className="li mute">كل البضاعة متوفرة.</p>}</div></>}
            <h2>آخر الحركات</h2><div className="list">{recent.map((d) => <DocRow key={d.id} d={d} open={() => openDoc(d.id)} />)}{!recent.length && <p className="li mute">لا توجد حركات بعد.</p>}</div>
            {more > 0 && <button className="btn" onClick={() => void loadMore()}>اعرض أكثر</button>}
          </section>
        </div>
      </div></main>
      {sheet === "receipt" ? <ReceiptSheet kind="receipt" onClose={() => setSheet("")} /> : sheet === "transfer" ? <TransferSheet position={position} onClose={() => setSheet("")} />
        : sheet === "close" ? <CloseDay onClose={() => setSheet("")} /> : sheet === "password" ? <PasswordSheet onClose={() => setSheet("")} />
          : sheet === "me" ? <Sheet title={me.username} onClose={() => setSheet("")}><button className="btn" onClick={() => setSheet("password")}>غيّر كلمة المرور</button><button className="btn give" onClick={() => void logout()}>اخرج من النظام</button></Sheet>
            : sheet && <CashSheet kind={sheet} position={position} onClose={() => setSheet("")} />}
    </div>
  );
}

function TransferSheet({ position, onClose }: { position: Position | null; onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState("cash");
  const [to, setTo] = useState("bank");
  const [date, setDate] = useState(today());
  const m = parseMoney(amount);
  const check = useCheck(shortOf(position, from, m ?? 0));
  function submit() {
    if (!m) return setError("اكتب المبلغ.");
    if (from === to) return setError("اختر مكانين مختلفين.");
    if (!check.ok()) return setError("");
    void send("transfers/", { amount: toApi(m), account: from, to_account: to, ...(date !== today() ? { date } : {}) }, () => { toast("نُقل المال"); onClose(); });
  }
  return <Sheet title="نقل مال" onClose={onClose} locked={busy || locked} dirty={!!amount}><Form error={error} busy={busy} locked={locked} warning={check.shown} button="انقل" onSubmit={submit}>
    <Field label="المبلغ" value={amount} set={setAmount} money className="big" placeholder="0" autoFocus />
    <div className="pair"><Choice label="من" value={from} set={setFrom} options={PLACES} /><Choice label="إلى" value={to} set={setTo} options={PLACES} /></div><WhenField value={date} set={setDate} /></Form></Sheet>;
}

/** Counting the drawer: what the system expects, what is there, and the difference. Nothing is locked. */
function CloseDay({ onClose }: { onClose: () => void }) {
  const { toast, openDoc } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [day, setDay] = useState<Profit | null>(null);
  const [expected, setExpected] = useState<number | null>(null);
  useEffect(() => {
    api<Profit>(`reports/profit/?start=${today()}`).then(setDay, () => undefined);
    api<Position>("reports/position/").then((p) => setExpected(fromApi(p.cash.cash)), (e: ApiError) => setError(e.message));
  }, []);
  const m = parseMoney(counted);
  const gap = m === null || expected === null ? null : m - expected;
  function submit() {
    if (m === null) return setError("عُدّ الدرج واكتب المبلغ.");
    if (expected === null) return setError("لحظة، نحسب المفروض في الدرج.");
    if (gap && !notes.trim()) return setError("اكتب سبب الفرق، أو «غير معروف».");
    void send<Doc>("cash-counts/", { counted: toApi(m), expected: toApi(expected), notes }, (doc) => { toast("سُجّل عدّ الدرج"); onClose(); openDoc(doc.id); });
  }
  return <Sheet title="عدّ الدرج" onClose={onClose} locked={busy || locked} dirty={!!counted}><Form error={error} busy={busy} locked={locked} button="سجّل العدّ" onSubmit={submit}>
    {day && <dl className="facts"><div><dt>مبيعات اليوم</dt><dd><Money m={fromApi(day.sales)} /></dd></div><div><dt>قبضت نقداً</dt><dd><Money m={fromApi(day.collected_by.cash)} /></dd></div><div><dt>تحويل وبطاقة</dt><dd><Money m={fromApi(day.collected_by.bank) + fromApi(day.collected_by.card)} /></dd></div><div><dt>مصاريف اليوم</dt><dd><Money m={fromApi(day.expenses)} /></dd></div></dl>}
    <div className="row"><span>المفروض في الدرج</span><span className="total">{expected === null ? "…" : <Money m={expected} />}</span></div>
    <Field label="كم عددت في الدرج؟" value={counted} set={setCounted} money className="big" placeholder="0" autoFocus />
    {gap !== null && <p className={gap < 0 ? "warn" : "good"}>{gap === 0 ? "مطابق." : <>{gap < 0 ? "ناقص " : "زائد "}<Money m={Math.abs(gap)} />، يدخل في فروق الدرج.</>}</p>}
    {!!gap && <Field label="سبب الفرق" value={notes} set={setNotes} />}</Form></Sheet>;
}

function CashSheet({ kind, position, onClose }: { kind: Move; position: Position | null; onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [amount, setAmount] = useState("");
  const [why, setWhy] = useState("");
  const [date, setDate] = useState(today());
  const [account, setAccount] = useState("cash");
  const m = parseMoney(amount);
  const check = useCheck(kind === "capital" ? "" : shortOf(position, account, m ?? 0));
  function submit() {
    if (!m) return setError("اكتب المبلغ، مثلاً 25.500");
    if (kind === "expenses" && !why.trim()) return setError("اكتب نوع المصروف.");
    if (!check.ok()) return setError("");
    void send(kind + "/", { amount: toApi(m), category: why, account, ...(date !== today() ? { date } : {}) }, () => { toast("سُجّل"); onClose(); });
  }
  return <Sheet title={MOVES[kind]} onClose={onClose} locked={busy || locked} dirty={!!amount || !!why}><Form error={error} busy={busy} locked={locked} warning={check.shown} button="سجّل" onSubmit={submit}>
    <Field label="المبلغ" value={amount} set={setAmount} money className="big" placeholder="0" autoFocus />
    <Field label={kind === "expenses" ? "نوع المصروف" : "السبب (اختياري)"} value={why} set={setWhy} placeholder={kind === "expenses" ? "مثلاً: كهرباء" : ""} maxLength={60} />
    {kind === "drawings" && <p className="sm mute">مصروفك الشخصي: يخرج من المال ولا يُخصم من ربح المحل.</p>}
    <Choice label={kind === "capital" ? "إلى" : "من"} value={account} set={setAccount} options={PLACES} /><WhenField value={date} set={setDate} /></Form></Sheet>;
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const { me, toast } = useApp();
  const { send, busy, error, setError } = useSubmit();
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  function submit() {
    if (!old || !next) return setError("اكتب الحالية والجديدة.");
    if (next !== again) return setError("الجديدتان غير متطابقتين.");
    void send<{ csrf: string }>("me/password/", { old, new: next }, (r) => { setCsrf(r.csrf); toast("تغيّرت كلمة المرور"); onClose(); });
  }
  return <Sheet title="كلمة المرور" onClose={onClose} locked={busy}><Form error={error} busy={busy} button="غيّرها" onSubmit={submit}>
    <input hidden name="username" autoComplete="username" value={me.username} readOnly />
    <Field label="الحالية" value={old} set={setOld} type="password" autoComplete="current-password" />
    <Field label="الجديدة" value={next} set={setNext} type="password" autoComplete="new-password" />
    <Field label="الجديدة مرة أخرى" value={again} set={setAgain} type="password" autoComplete="new-password" />
    <p className="sm mute">تبقى مفتوحاً هنا، وتخرج من بقية الأجهزة.</p></Form></Sheet>;
}
