import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useApp } from "./app-context";
import { plain, today as todayDate, type Mills } from "./money";
import type { Product } from "./api";
import { isTouch, useBackButton } from "./phone";

export const Money = ({ m }: { m: Mills }) => <span className="n">{plain(m)} <small>د.ل</small></span>;
export const Num = ({ v }: { v: number }) => <span className="n">{v}</span>;

const OIL: [RegExp, string][] = [
  [/ATF|فتيس/i, "#c93a36"], [/^0W/i, "#f6cf57"], [/^5W/i, "#efb02b"], [/^10W/i, "#d98a1d"],
  [/^(15|20|25)W|^[4-9]0$/i, "#a5571a"], [/W-?(80|90|140)/i, "#8f4f1e"],
];
const JUG = "M22 46Q22 38 28 33L36 26H60L64 23Q67 20 72 22L84 28Q90 31 90 38V116Q90 126 80 126H24Q14 126 14 116V62Q14 54 22 46ZM70 38Q68 37 68 40V64Q68 68 71 69L77 72Q80 73 80 70V45Q80 43 78 42Z";
const DRUM = "M14 14Q14 8 20 8H80Q86 8 86 14V118Q86 124 80 124H20Q14 124 14 118Z";

/** The oil level is the stock: full at five times the reorder point, its colour is the viscosity. */
export function Can({ p, className = "" }: { p: Pick<Product, "grade" | "unit" | "stock" | "low_stock_at"> & { image?: string | null }; className?: string }) {
  const clip = useId();
  const drum = p.unit.includes("برميل");
  const full = p.low_stock_at ? p.low_stock_at * 5 : 24;
  const level = Math.max(0, Math.min(1, p.stock / full));
  const y = (drum ? 10 : 26) + (drum ? 112 : 100) * (1 - level);
  if (p.image) return <span className={"can photo " + className}><img src={p.image} alt="" loading="lazy" /><i style={{ width: `${level * 100}%` }} className={p.stock <= p.low_stock_at ? "low" : ""} /></span>;
  const colour = OIL.find(([pattern]) => pattern.test(p.grade))?.[1] ?? "#d9a53b";
  const label = p.grade || "زيت";
  return (
    <svg className={"can " + className} viewBox="0 0 104 132" aria-hidden="true">
      <clipPath id={clip}><path d={drum ? DRUM : JUG} clipRule="evenodd" /></clipPath>
      {!drum && <rect x="36" y="6" width="26" height="17" rx="4" fill="var(--fg)" />}
      <g clipPath={`url(#${clip})`}>
        <rect width="104" height="132" fill="var(--glass)" />
        {level > 0 && <path className="lv" d={`M0 ${y + 2}Q26 ${y - 3} 52 ${y + 2}T104 ${y + 2}V132H0Z`} fill={colour} />}
        {drum ? <path d="M14 44H86M14 90H86" stroke="#1a1d2e" strokeOpacity=".3" strokeWidth="3" />
          : <rect x="17" y="40" width="5" height="76" rx="2.5" fill="#fff" opacity=".35" />}
      </g>
      <rect x={drum ? 20 : 21} y="80" width={drum ? 60 : 62} height="27" rx="4" fill="#fff" />
      <text x={drum ? 50 : 52} y="98.5" textAnchor="middle" fontFamily="Alexandria,sans-serif" fontSize={label.length > 7 ? 10 : 13.5}
        fontWeight="700" fill="#1a1d2e" direction="ltr">{label.slice(0, 10)}</text>
    </svg>
  );
}

/** The mark keeps "5W-30" readable after an Arabic name. */
export const ProductName = ({ name, grade }: { name: string; grade: string }) => <>{name}{grade && ` ‎${grade}`}</>;

const PATHS = {
  sell: "M4 5h2l2 10h10l2-7H7M9 20h.01M17 20h.01", accounts: "M4 5h16v11H11l-4 4v-4H4zM8 9h8M8 12h5",
  stock: "M8 8V4h5v4M8 8h6l4 3v9H5v-9zM9 14h5", today: "M4 20V10M10 20V4M16 20v-7M21 20H2",
  find: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4", back: "M9 5l7 7-7 7",
  invoices: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", filter: "M4 6h16M7 12h10M10 18h4",
  eye: "M2 12q4-7 10-7t10 7q-4 7-10 7T2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", hide: "M2 12q4-7 10-7t10 7q-4 7-10 7T2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 3l16 18",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21q1-6 8-6t8 6",
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg viewBox="0 0 24 24" width="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
export const Brand = () => (
  <div className="brand"><img src="/logo.svg" alt="" />صهيب للزيوت</div>
);

export function Sheet({ title, onClose, locked, children }: { title: ReactNode; onClose: () => void; locked?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  const close = () => { if (!locked) onClose(); };
  useBackButton(true, close);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === ref.current) close(); }}>
      <div className="dh"><h2>{title}</h2><button type="button" className="x" aria-label="إغلاق" disabled={locked} onClick={close}>×</button></div>
      <div className="db">{children}</div>
    </dialog>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; value: string; set: (v: string) => void; money?: boolean; count?: boolean };
export function Field({ label, set, money, count, autoFocus, ...rest }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  if (rest.type === "password") return (
    <div className="f"><label htmlFor={id}>{label}</label>
      <span className="secret">
        {/* Shown left to right, or a trailing "!" would jump to the wrong end. */}
        <input id={id} {...rest} type={shown ? "text" : "password"} dir="ltr" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => set(e.target.value)} />
        <button type="button" aria-label={shown ? "أخفِ كلمة المرور" : "أظهر كلمة المرور"} aria-pressed={shown} onClick={() => setShown(!shown)}><Icon name={shown ? "hide" : "eye"} /></button>
      </span></div>
  );
  return (
    <label className="f" htmlFor={id}>{label}
      <input id={id} autoComplete="off" {...(money ? { inputMode: "decimal" as const, dir: "ltr" } : count ? { inputMode: "numeric" as const, dir: "ltr" } : {})}
        {...rest} autoFocus={autoFocus && !isTouch()} onChange={(e) => set(e.target.value)} />
    </label>
  );
}

export function Choice({ label, value, set, options }: { label: ReactNode; value: string; set: (v: string) => void; options: [string, string][] }) {
  const id = useId();
  return (
    <label className="f" htmlFor={id}>{label}
      <select id={id} value={value} onChange={(e) => set(e.target.value)}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
    </label>
  );
}

/** A form that says what is wrong, and keeps its fields frozen while an answer is uncertain. */
export function Form({ error, busy, locked, button, onSubmit, children }: {
  error: string; busy: boolean; locked?: boolean; button: ReactNode; onSubmit: () => void; children: ReactNode;
}) {
  return (
    <form noValidate style={{ display: "grid", gap: 14 }} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <fieldset disabled={busy || locked}>{children}</fieldset>
      {error && <p className="err" role="alert">{error}</p>}
      <button className="btn gold" disabled={busy}>{busy ? "لحظة…" : locked ? "أعد المحاولة" : button}</button>
    </form>
  );
}

export const Search = ({ value, set, label }: { value: string; set: (v: string) => void; label: string }) => (
  <div className="search"><Icon name="find" /><input id="q" type="search" aria-label={label} placeholder={label} value={value} autoComplete="off" onChange={(e) => set(e.target.value)} /></div>
);
export const Back = ({ onClick }: { onClick: () => void }) => <button className="back" aria-label="رجوع" onClick={onClick}><Icon name="back" /></button>;
export const PLACES: [string, string][] = [["cash", "الدرج"], ["bank", "المصرف"], ["card", "البطاقة"]];
export const ACCOUNTS: [string, string][] = [["cash", "نقداً"], ["bank", "تحويل مصرفي"], ["card", "بطاقة"]];

const STATUS = { paid: "خالصة", partial: "جزئية", unpaid: "غير مدفوعة", voided: "ملغاة" };
export const Status = ({ status, left }: { status: keyof typeof STATUS; left: Mills }) => (
  <span className={"badge " + status}>{status === "partial" ? <>باقي <Money m={left} /></> : STATUS[status]}</span>
);

/** Only the owner may write an operation in the past; for everyone else it is simply today. */
export function WhenField({ value, set }: { value: string; set: (v: string) => void }) {
  const { owner } = useApp();
  return owner ? <Field label="التاريخ" type="date" value={value} set={(v) => set(v || todayDate())} max={todayDate()} /> : null;
}

export async function copyText(text: string, toast: (text: string) => void) {
  try { await navigator.clipboard.writeText(text); toast("نُسخ، الصقه في واتساب"); }
  catch { toast("لم يسمح المتصفح بالنسخ."); }
}
