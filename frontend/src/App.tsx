import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, setCsrf, type Label, type Me, type Party, type Product } from "./api";
import { AppContext } from "./app-context";
import { Accounts } from "./Accounts";
import { DocSheet } from "./Doc";
import { Home } from "./Home";
import { Invoices, Purchases } from "./Invoices";
import { Reports } from "./Reports";
import type { Cart } from "./cart";
import { Sell } from "./Sell";
import { Stock } from "./Stock";
import { Brand, Field, Icon } from "./ui";

// The bottom bar of the old system, kept: home, sell, invoices, purchases, debts. Products and
// profit are opened from the home screen (and products sit in the side bar of a wide screen).
const VIEWS = { home: "الرئيسية", sell: "بيع", invoices: "فواتير", purchases: "مشتريات", accounts: "ديون", stock: "البضاعة" } as const;
type Tab = keyof typeof VIEWS;
type View = Tab | "reports";
const viewFromHash = (): View => {
  const name = location.hash.slice(1);
  return name in VIEWS || name === "reports" ? (name as View) : "home";
};

export function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState("");
  const check = useCallback(async () => {
    setError("");
    try {
      const user = await api<Me>("me/");
      setCsrf(user.csrf); setMe(user);
    } catch (e) {
      const status = (e as ApiError).status;
      if (status === 401 || status === 403) setMe(null);
      else setError((e as ApiError).message);
    }
  }, []);
  useEffect(() => {
    void check();
    window.addEventListener("check-session", check);
    return () => window.removeEventListener("check-session", check);
  }, [check]);
  if (me) return <Shop key={me.id} me={me} />;
  if (me === null) return <Login done={check} />;
  return <div className="center">{error ? <><p>{error}</p><button className="chip" onClick={check}>أعد المحاولة</button></> : <p>لحظة…</p>}</div>;
}

function Login({ done }: { done: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true); setError("");
    try {
      setCsrf((await api<{ csrf: string }>("login/")).csrf);
      await api("login/", "POST", { username, password });
      await done();
    } catch (e) { setError((e as ApiError).message); setBusy(false); }
  }
  return (
    <div className="login"><form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Brand />
      <Field label="اسم المستخدم" value={username} set={setUsername} name="username" autoComplete="username" autoCapitalize="none" required />
      <Field label="كلمة المرور" value={password} set={setPassword} name="password" type="password" autoComplete="current-password" required />
      {error && <p className="err" role="alert">{error}</p>}
      <button className="btn gold" disabled={busy}>ادخل</button>
    </form></div>
  );
}

function Shop({ me }: { me: Me }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [brands, setBrands] = useState<Label[]>([]);
  const [grades, setGrades] = useState<Label[]>([]);
  const [party, setParty] = useState<string | null>(null);
  const [cartKey, setCartKey] = useState(0);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>(viewFromHash);
  const [message, setMessage] = useState("");
  const [docId, setDocId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const timer = useRef<number>(undefined);
  const turn = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++turn.current;
    const [p, a, b, g] = await Promise.all([api<Product[]>("products/"), api<Party[]>("parties/"), api<Label[]>("brands/"), api<Label[]>("grades/")]);
    if (mine !== turn.current) return; // a newer reload is on its way
    setProducts(p); setParties(a); setBrands(b); setGrades(g); setVersion((v) => v + 1); setError("");
  }, []);
  const load = useCallback(() => reload().catch((e: ApiError) => setError(e.message)), [reload]);

  useEffect(() => {
    void load();
    const onHash = () => setView(viewFromHash());
    const onShow = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("hashchange", onHash);
    document.addEventListener("visibilitychange", onShow);
    return () => { window.removeEventListener("hashchange", onHash); document.removeEventListener("visibilitychange", onShow); };
  }, [load]);

  const toast = useCallback((text: string) => {
    setMessage(text); clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMessage(""), 2600);
  }, []);
  const go = useCallback((name: string) => { if (location.hash !== "#" + name) location.hash = name; }, []);

  const editSale = useCallback((cart: Cart) => {
    try { sessionStorage.setItem("cart", JSON.stringify(cart)); } catch { /* private window */ }
    setCartKey((k) => k + 1); setDocId(null); go("sell");
  }, [go]);

  const openParty = useCallback((id: string) => { setDocId(null); setParty(id); go("accounts"); }, [go]);
  useEffect(() => { if (view !== "accounts") setParty(null); }, [view]);

  if (!products)
    return <div className="center"><p>{error || "نحضّر البضاعة والحسابات…"}</p>{error && <button className="chip" onClick={load}>أعد المحاولة</button>}</div>;

  const owner = me.role === "owner";
  const Screen = { home: Home, sell: Sell, invoices: Invoices, purchases: owner ? Purchases : Home, reports: owner ? Reports : Home, accounts: Accounts, stock: Stock }[view];
  return (
    <AppContext.Provider value={{ me, owner, products, parties, brands, grades, editSale, openParty, party, reload, toast, version, openDoc: setDocId, go }}>
      <Screen key={view + cartKey + (view === "accounts" ? party ?? "" : "")} nav={
        <nav className="nav" aria-label="الأقسام"><Brand />
          {(Object.keys(VIEWS) as Tab[]).filter((name) => owner || name !== "purchases").map((name) => (
            <button key={name} className={"tab" + (name === "stock" ? " hide-phone" : "")} aria-current={view === name || (name === "home" && view === "reports") ? "page" : undefined} onClick={() => go(name)}><Icon name={name} />{VIEWS[name]}</button>
          ))}
        </nav>} />
      {docId && <DocSheet key={docId} id={docId} onClose={() => setDocId(null)} />}
      {message && <div key={message} className="toast" role="status" popover="manual" ref={(el) => { if (el && !el.matches(":popover-open")) el.showPopover?.(); }}>{message}</div>}
    </AppContext.Provider>
  );
}
