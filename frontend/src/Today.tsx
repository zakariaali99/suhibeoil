import { useEffect, useState, type ReactNode } from "react";
import { api, setCsrf, type ApiError, type Doc, type DocPage as Page, type User } from "./api";
import { useApp, useSubmit } from "./app-context";
import { fromApi, parseMoney, today, toApi } from "./money";
import { ReceiptSheet } from "./Receipt";
import type { Profit } from "./Reports";
import { DocRow } from "./Invoices";
import { Can, Choice, Field, Form, Money, Num, ProductName, PLACES, Sheet, WhenField } from "./ui";

type Position = { owed_to_us: string; we_owe: string; stock_value: string; cash: Record<string, string> };
const MOVES = { expenses: "مصروف", drawings: "سحب", capital: "إيداع" } as const;
type Move = keyof typeof MOVES;
const PERIODS = { day: "اليوم", month: "هذا الشهر", all: "منذ البداية" } as const;

export function Today({ nav }: { nav: ReactNode }) {
  const { owner, me, products, parties, version, openDoc, openParty, go } = useApp();
  const [position, setPosition] = useState<Position | null>(null);
  const [profit, setProfit] = useState<Profit | null>(null);
  const [period, setPeriod] = useState<keyof typeof PERIODS>("day");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [more, setMore] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<"" | Move | "users" | "receipt" | "transfer" | "close" | "password">("");
  useEffect(() => {
    let live = true;
    const start = period === "day" ? today() : period === "month" ? today().slice(0, 8) + "01" : "";
    Promise.all([
      owner ? api<Position>("reports/position/") : null,
      owner ? api<Profit>("reports/profit/" + (start && `?start=${start}`)) : null,
      api<Page>("documents/"),
    ]).then(([pos, pro, page]) => { if (live) { setPosition(pos); setProfit(pro); setDocs(page!.results); setMore(page!.next ? 2 : 0); setError(""); } },
      (e: ApiError) => live && setError(e.message));
    return () => { live = false; };
  }, [owner, period, version, refresh]);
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
  const due = parties.filter((p) => fromApi(p.balance) > 0).sort((a, b) => fromApi(b.balance) - fromApi(a.balance)).slice(0, 5);
  const low = products.filter((p) => p.is_active && p.stock <= p.low_stock_at).sort((a, b) => a.stock - b.stock).slice(0, 6);
  const owed = fromApi(position?.owed_to_us), owe = fromApi(position?.we_owe), net = fromApi(profit?.net_profit);
  return (
    <div className="app solo">
      {nav}
      <main className="main"><div className="wrap">
        <div className="top"><h1>اليوم</h1><div className="acts"><button className="chip on" onClick={() => setSheet("receipt")}>إيصال قبض</button>{owner && <button className="chip" onClick={() => go("reports")}>التقارير</button>}{owner && <button className="chip" onClick={() => setSheet("users")}>المستخدمون</button>}<button className="chip" onClick={() => setSheet("password")}>كلمة المرور</button><button className="chip" onClick={() => void logout()}>خروج {me.username}</button></div></div>
        {error && <p className="warn">{error}</p>}
        <div className="two">
          <section>
            {position && <><div className="cash"><div><p>في الدرج الآن</p><Money m={fromApi(position.cash.cash)} /></div>
              <p>المصرف <Plain m={fromApi(position.cash.bank)} />، البطاقة <Plain m={fromApi(position.cash.card)} /></p>
              <div className="pair three">{(Object.keys(MOVES) as Move[]).map((k) => <button key={k} onClick={() => setSheet(k)}>{MOVES[k]}</button>)}<button onClick={() => setSheet("transfer")}>نقل مال</button><button className="wide" onClick={() => setSheet("close")}>إقفال اليوم</button></div></div>
              <div className="bal"><div className="row"><span>لنا <b className="good"><Money m={owed} /></b></span><span>علينا <b className="bad"><Money m={owe} /></b></span></div>
                {owed + owe > 0 && <div className="scale" aria-hidden="true"><i style={{ flex: owed }} /><i style={{ flex: owe }} /></div>}
                <div className="row sm mute"><span>قيمة البضاعة</span><Money m={fromApi(position.stock_value)} /></div></div></>}
            {profit && <><div className="seg" role="group" aria-label="الفترة">{(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((k) => <button key={k} aria-pressed={period === k} onClick={() => setPeriod(k)}>{PERIODS[k]}</button>)}</div>
              <div className="sum three"><div>المبيعات<Money m={fromApi(profit.sales)} /></div><div>المحصّل<Money m={fromApi(profit.collected)} /></div><div>{net < 0 ? "الخسارة" : "الربح الصافي"}<span className={net < 0 ? "bad" : "good"}><Money m={Math.abs(net)} /></span></div></div>
              <dl className="bal facts"><div><dt>ربح البيع</dt><dd><Money m={fromApi(profit.gross_profit)} /></dd></div><div><dt>المصاريف</dt><dd><Money m={fromApi(profit.expenses)} /></dd></div><div><dt>فروق الجرد</dt><dd><Money m={fromApi(profit.stock_differences)} /></dd></div><div><dt>فروق الدرج</dt><dd><Money m={fromApi(profit.cash_differences)} /></dd></div><div><dt>سحب شخصي (خارج الربح)</dt><dd><Money m={fromApi(profit.drawings)} /></dd></div></dl></>}
          </section>
          <section>
            {owner && <><h2>حصّل من</h2><div className="list">{due.map((p) => <button key={p.id} className="li" onClick={() => openParty(p.id)}><span className="av">{p.name[0]}</span><span className="g"><b>{p.name}</b><span className="sm mute n">{p.last_date}</span></span><span className="amt good"><Money m={fromApi(p.balance)} /></span></button>)}{!due.length && <p className="li mute">لا ديون لك عند أحد.</p>}</div>
              <h2>اطلب من المورد</h2><div className="list">{low.map((p) => <button key={p.id} className="li" onClick={() => go("stock")}><Can p={p} /><span className="g"><b><ProductName name={p.title} grade={p.grade} /></b><span className="sm bad">باقي <Num v={p.stock} /> {p.unit}</span></span></button>)}{!low.length && <p className="li mute">كل البضاعة متوفرة.</p>}</div></>}
            <h2>آخر الحركات</h2><div className="list">{docs.map((d) => <DocRow key={d.id} d={d} open={() => openDoc(d.id)} />)}{!docs.length && <p className="li mute">لا توجد حركات بعد.</p>}</div>
            {more > 0 && <button className="btn" onClick={() => void loadMore()}>اعرض أكثر</button>}
          </section>
        </div>
      </div></main>
      {sheet === "receipt" ? <ReceiptSheet kind="receipt" onClose={() => setSheet("")} /> : sheet === "transfer" ? <TransferSheet onClose={() => setSheet("")} />
        : sheet === "close" ? position && <CloseDay expected={fromApi(position.cash.cash)} refresh={() => setRefresh((n) => n + 1)} onClose={() => setSheet("")} /> : sheet === "password" ? <PasswordSheet onClose={() => setSheet("")} /> : sheet === "users" ? <UsersSheet onClose={() => setSheet("")} /> : sheet && <CashSheet kind={sheet} onClose={() => setSheet("")} />}
    </div>
  );
}

const Plain = ({ m }: { m: number }) => <bdi>{(m / 1000).toLocaleString("en-US")} د.ل</bdi>;

function TransferSheet({ onClose }: { onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState("cash");
  const [to, setTo] = useState("bank");
  const [date, setDate] = useState(today());
  function submit() {
    const m = parseMoney(amount);
    if (!m) return setError("اكتب المبلغ.");
    if (from === to) return setError("اختر مكانين مختلفين.");
    void send("transfers/", { amount: toApi(m), account: from, to_account: to, ...(date !== today() ? { date } : {}) }, () => { toast("نُقل المال"); onClose(); });
  }
  return <Sheet title="نقل مال" onClose={onClose} locked={busy || locked}><Form error={error} busy={busy} locked={locked} button="انقل" onSubmit={submit}>
    <Field label="المبلغ" value={amount} set={setAmount} money className="big" placeholder="0" autoFocus />
    <div className="pair"><Choice label="من" value={from} set={setFrom} options={PLACES} /><Choice label="إلى" value={to} set={setTo} options={PLACES} /></div><WhenField value={date} set={setDate} /></Form></Sheet>;
}

function CloseDay({ expected, refresh, onClose }: { expected: number; refresh: () => void; onClose: () => void }) {
  const { toast, openDoc } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [day, setDay] = useState<Profit | null>(null);
  useEffect(() => { refresh(); api<Profit>(`reports/profit/?start=${today()}`).then(setDay, () => undefined); }, []);
  const m = parseMoney(counted);
  const gap = m === null ? null : m - expected;
  function submit() {
    if (m === null) return setError("عُدّ الدرج واكتب المبلغ.");
    if (gap && !notes.trim()) return setError("اكتب سبب الفرق، أو «غير معروف».");
    void send<Doc>("cash-counts/", { counted: toApi(m), expected: toApi(expected), notes }, (doc) => { toast("أُقفل اليوم"); onClose(); openDoc(doc.id); });
  }
  return <Sheet title="إقفال اليوم" onClose={onClose} locked={busy || locked}><Form error={error} busy={busy} locked={locked} button="أقفل اليوم" onSubmit={submit}>
    {day && <dl className="facts"><div><dt>مبيعات اليوم</dt><dd><Money m={fromApi(day.sales)} /></dd></div><div><dt>قبضت نقداً</dt><dd><Money m={fromApi(day.collected_by.cash)} /></dd></div><div><dt>تحويل وبطاقة</dt><dd><Money m={fromApi(day.collected_by.bank) + fromApi(day.collected_by.card)} /></dd></div><div><dt>مصاريف اليوم</dt><dd><Money m={fromApi(day.expenses)} /></dd></div></dl>}
    <div className="row"><span>المفروض في الدرج</span><span className="total"><Money m={expected} /></span></div>
    <Field label="كم عددت في الدرج؟" value={counted} set={setCounted} money className="big" placeholder="0" autoFocus />
    {gap !== null && <p className={gap < 0 ? "warn" : "good"}>{gap === 0 ? "مطابق." : <>{gap < 0 ? "ناقص " : "زائد "}<Money m={Math.abs(gap)} />، يدخل في فروق الدرج.</>}</p>}
    {!!gap && <Field label="سبب الفرق" value={notes} set={setNotes} />}</Form></Sheet>;
}

function CashSheet({ kind, onClose }: { kind: Move; onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [amount, setAmount] = useState("");
  const [why, setWhy] = useState("");
  const [date, setDate] = useState(today());
  const [account, setAccount] = useState("cash");
  function submit() {
    const m = parseMoney(amount);
    if (!m) return setError("اكتب المبلغ، مثلاً 25.500");
    if (kind === "expenses" && !why.trim()) return setError("اكتب نوع المصروف.");
    void send(kind + "/", { amount: toApi(m), category: why, account, ...(date !== today() ? { date } : {}) }, () => { toast("سُجّل"); onClose(); });
  }
  return <Sheet title={MOVES[kind]} onClose={onClose} locked={busy || locked}><Form error={error} busy={busy} locked={locked} button="سجّل" onSubmit={submit}>
    <Field label="المبلغ" value={amount} set={setAmount} money className="big" placeholder="0" autoFocus />
    <Field label={kind === "expenses" ? "نوع المصروف" : "السبب (اختياري)"} value={why} set={setWhy} placeholder={kind === "expenses" ? "مثلاً: كهرباء" : ""} maxLength={60} />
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

function UsersSheet({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<User | "new" | null>(null);
  const load = () => api<{ results: User[] }>("users/").then((p) => setUsers(p.results), (e: ApiError) => setError(e.message));
  useEffect(() => { void load(); }, []);
  if (edit) return <UserForm key="form" user={edit === "new" ? null : edit} onClose={() => setEdit(null)} saved={() => { setEdit(null); void load(); }} />;
  return <Sheet key="list" title="المستخدمون" onClose={onClose}>{error && <p className="err">{error}</p>}<div className="list">{users.map((u) => <button key={u.id} className="li" onClick={() => setEdit(u)}><span className="av">{u.username[0]}</span><span className="g"><b>{u.username}</b><span className="sm mute">{u.role === "owner" ? "مالك" : "بائع"}{!u.is_active && "، موقوف"}</span></span></button>)}</div><button className="btn gold" onClick={() => setEdit("new")}>+ مستخدم جديد</button></Sheet>;
}

function UserForm({ user, onClose, saved }: { user: User | null; onClose: () => void; saved: () => void }) {
  const { send, busy, error, setError } = useSubmit();
  const [username, setUsername] = useState(user?.username ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>(user?.role ?? "seller");
  const [active, setActive] = useState(user?.is_active === false ? "no" : "yes");
  function submit() {
    if (!username.trim()) return setError("اكتب اسم المستخدم.");
    if (!user && !password) return setError("اكتب كلمة المرور.");
    void send(user ? `users/${user.id}/` : "users/", { username, role, is_active: active === "yes", ...(password ? { password } : {}) }, saved, user ? "PATCH" : "POST");
  }
  return <Sheet title={user ? user.username : "مستخدم جديد"} onClose={onClose} locked={busy}><Form error={error} busy={busy} button="احفظ" onSubmit={submit}>
    <Field label="اسم المستخدم" value={username} set={setUsername} autoCapitalize="none" />
    <Field label={user ? "كلمة مرور جديدة (اتركها فارغة لتبقى)" : "كلمة المرور"} value={password} set={setPassword} type="password" autoComplete="new-password" />
    <Choice label="صلاحيته" value={role} set={setRole} options={[["seller", "بائع: يبيع ويقبض فقط"], ["owner", "مالك: كل شيء"]]} />
    {user && <Choice label="الحساب" value={active} set={setActive} options={[["yes", "يعمل"], ["no", "موقوف"]]} />}</Form></Sheet>;
}
