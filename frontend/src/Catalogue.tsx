import { useState } from "react";
import type { Label, Product } from "./api";
import { useApp, useSubmit } from "./app-context";
import { normalizeName } from "./money";
import { DeleteButton } from "./Delete";
import { Choice, Field, Form, Icon, Sheet } from "./ui";

/** "5w30" finds "5W-30": letters and digits are what matters. */
const squeeze = (text: string) => normalizeName(text).replace(/[\s\-–_.]/g, "");
export const matchesProduct = (p: Product, q: string) =>
  normalizeName(q).split(" ").every((word) => squeeze(p.title + " " + p.grade).includes(squeeze(word)));

/** Company first, then only the viscosities that company has. */
export function useFilters(products: Product[], withEmpty = false) {
  const [brand, setBrand] = useState("");
  const [grade, setGrade] = useState("");
  const [q, setQ] = useState("");
  const names = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
  const brands = names(products.map((p) => p.brand));
  const ofBrand = products.filter((p) => !brand || p.brand === brand);
  const grades = names(ofBrand.map((p) => p.grade));
  const shown = ofBrand.filter((p) => (!grade || p.grade === grade) && matchesProduct(p, q));
  const [open, setOpen] = useState(false);
  const active = (brand ? 1 : 0) + (grade ? 1 : 0);
  const clear = () => { setBrand(""); setGrade(""); };
  const hasBrands = brands.length > 1 || (withEmpty && brands.length > 0);
  const filter = (hasBrands || grades.length > 1 || active > 0) && (
    <button className={"chip sq has-count" + (active ? " on" : "")} aria-expanded={open} aria-label="تصفية بالشركة واللزوجة" onClick={() => setOpen(!open)}>
      <Icon name="filter" />{active > 0 && <i className="count">{active}</i>}</button>);
  const panel = open ? <div className="filters">
    {hasBrands && <><h3>الشركة</h3><div className="chips" role="group" aria-label="الشركة">
      <button className="chip" aria-pressed={!brand} onClick={() => { setBrand(""); setGrade(""); }}>الكل</button>
      {brands.map((b) => <button key={b} className="chip" aria-pressed={brand === b} onClick={() => { setBrand(brand === b ? "" : b); setGrade(""); }}>{b}</button>)}</div></>}
    {grades.length > 1 && <><h3>اللزوجة</h3><div className="chips" role="group" aria-label="اللزوجة">
      <button className="chip" aria-pressed={!grade} onClick={() => setGrade("")}>الكل</button>
      {grades.map((g) => <button key={g} className="chip" aria-pressed={grade === g} onClick={() => setGrade(grade === g ? "" : g)}><bdi dir="ltr">{g}</bdi></button>)}</div></>}
    <div className="inline">{active > 0 && <button className="btn ghost" onClick={clear}>امسح الكل</button>}<button className="btn gold" onClick={() => setOpen(false)}>تم</button></div>
  </div> : active > 0 && <div className="chips"><button className="chip on" onClick={clear} aria-label="امسح التصفية">{brand}{brand && grade && " · "}{grade && <bdi dir="ltr">{grade}</bdi>} ✕</button></div>;
  return { q, setQ, shown, filter, panel };
}

export type ListName = "brands" | "grades";
const TEXT: Record<ListName, { one: string; many: string; example: string }> = {
  brands: { one: "الشركة", many: "الشركات", example: "كاسترول" }, grades: { one: "اللزوجة", many: "اللزوجات", example: "5W-30" },
};

/** Choose from the list, or add to it without leaving the form. */
export function PickLabel({ list, value, set }: { list: ListName; value: string; set: (id: string) => void }) {
  const app = useApp();
  const { send, busy, error } = useSubmit();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<Label[]>([]);
  const all = [...app[list], ...fresh.filter((f) => !app[list].some((l) => l.id === f.id))];
  const add = () => { if (name.trim()) void send<Label>(list + "/", { name }, (made) => { setFresh([...fresh, made]); set(made.id); setAdding(false); setName(""); }); };
  if (adding) return <div className="f"><Field label={`${TEXT[list].one} الجديدة`} value={name} set={setName} placeholder={TEXT[list].example} autoFocus maxLength={20} dir={list === "grades" ? "ltr" : undefined}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
    {error && <p className="err">{error}</p>}<div className="pair"><button type="button" className="chip on" disabled={busy || !name.trim()} onClick={add}>أضف</button><button type="button" className="chip" onClick={() => setAdding(false)}>رجوع</button></div></div>;
  return <Choice label={TEXT[list].one} value={value} set={(v) => (v === "+" ? setAdding(true) : set(v))}
    options={[["", "بدون"], ...all.filter((l) => l.is_active || l.id === value).map((l): [string, string] => [l.id, l.name]), ["+", "+ جديدة…"]]} />;
}

export function ListsSheet({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [list, setList] = useState<ListName>("brands");
  const [edit, setEdit] = useState<Label | "new" | null>(null);
  if (edit) return <LabelForm key="form" list={list} label={edit === "new" ? null : edit} onClose={() => setEdit(null)} />;
  return <Sheet key="list" title="الشركات واللزوجات" onClose={onClose}>
    <div className="seg">{(["brands", "grades"] as const).map((k) => <button key={k} aria-pressed={list === k} onClick={() => setList(k)}>{TEXT[k].many}</button>)}</div>
    <div className="list">{app[list].map((l) => <button key={l.id} className="li short" onClick={() => setEdit(l)}><span className="g"><b><bdi>{l.name}</bdi></b></span>
      <span className="sm mute">{l.is_active ? `${app.products.filter((p) => (list === "brands" ? p.brand_id : p.grade_id) === l.id).length} منتج` : "موقوفة"}</span></button>)}
      {!app[list].length && <p className="li mute">القائمة فارغة.</p>}</div>
    <button className="btn gold" onClick={() => setEdit("new")}>+ {TEXT[list].one.slice(2)} جديدة</button></Sheet>;
}

function LabelForm({ list, label, onClose }: { list: ListName; label: Label | null; onClose: () => void }) {
  const { send, busy, error, setError } = useSubmit();
  const [name, setName] = useState(label?.name ?? "");
  const [active, setActive] = useState(label?.is_active === false ? "no" : "yes");
  return <Sheet title={label ? `تعديل ${label.name}` : `${TEXT[list].one.slice(2)} جديدة`} onClose={onClose} locked={busy}>
    <Form error={error} busy={busy} button="احفظ" onSubmit={() => { if (!name.trim()) return setError("اكتب الاسم."); void send(label ? `${list}/${label.id}/` : list + "/", { name, is_active: active === "yes" }, onClose, label ? "PATCH" : "POST"); }}>
      <Field label="الاسم" value={name} set={setName} placeholder={TEXT[list].example} maxLength={list === "grades" ? 20 : 100} autoFocus />
      {label && <Choice label="في القائمة" value={active} set={setActive} options={[["yes", "ظاهرة"], ["no", "موقوفة، لا تظهر لمنتج جديد"]]} />}</Form>
    {label && <DeleteButton path={`${list}/${label.id}/`} name={label.name} kind={list === "brands" ? "الشركة" : "اللزوجة"} done={onClose} />}</Sheet>;
}
