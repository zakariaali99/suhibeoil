import { useState, type ReactNode } from "react";
import { api, type ApiError, type Doc, type Product, type Tier } from "./api";
import { TIERS, useApp, useSubmit } from "./app-context";
import { ListsSheet, PickLabel, useFilters } from "./Catalogue";
import { editable, fromApi, parseCount, parseMoney, plain, toApi, today } from "./money";
import { useBackButton } from "./phone";
import { ACCOUNTS, Back, Can, Choice, Field, Form, Money, Num, ProductName, Search, Sheet, WhenField, PLACES } from "./ui";

const urgency = (p: Product) => (p.stock - p.low_stock_at) / Math.max(1, p.low_stock_at);

export function Stock({ nav }: { nav: ReactNode }) {
  const { products, owner } = useApp();
    const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useBackButton(open, () => setOpen(false));
  const [sheet, setSheet] = useState<"" | "new" | "receive" | "lists">("");
  const { q, setQ, shown: found, company, viscosity } = useFilters(products);
  const shown = [...found].sort((a, b) => Number(b.is_active) - Number(a.is_active) || urgency(a) - urgency(b));
  const product = products.find((p) => p.id === (picked ?? shown[0]?.id));
  return (
    <div className={"app" + (product ? "" : " solo") + (open ? " open" : "")}>
      {nav}
      <main className="main"><div className="wrap">
        <div className="top"><h1>البضاعة</h1>{owner && <div className="acts"><button className="chip" disabled={!products.length} onClick={() => setSheet("receive")}>وصلت بضاعة</button><button className="chip" onClick={() => setSheet("new")}>+ منتج جديد</button><button className="chip" onClick={() => setSheet("lists")}>الشركات واللزوجات</button></div>}</div>
        <div className="finder"><div className="inline"><Search value={q} set={setQ} label="ابحث في البضاعة" />{company}</div>{viscosity}</div>
        <div className="list">{shown.map((p) => (
          <button key={p.id} className={"li" + (p.id === product?.id ? " on" : "")} onClick={() => { setPicked(p.id); setOpen(true); }}><Can p={p} />
            <span className="g"><b><ProductName name={p.title} grade={p.grade} /></b><span className="mute sm">{p.retail_price ? <>تجزئة <Money m={fromApi(p.retail_price)} /></> : "بلا سعر تجزئة"}</span></span>
            <span className="end"><span className="amt"><Num v={p.stock} /></span><br /><span className={"sm " + (p.is_active && p.stock <= p.low_stock_at ? "bad" : "mute")}>{!p.is_active ? "موقوف" : p.stock <= p.low_stock_at ? "اطلب الآن" : p.unit}</span></span></button>))}
          {!shown.length && <p className="li mute">{q ? "لا يوجد منتج بهذا الاسم." : products.length ? "لا منتج بهذا الاختيار." : "لا توجد منتجات بعد. أضف أول منتج."}</p>}</div>
      </div></main>
      {product && <Detail key={product.id} p={product} back={() => setOpen(false)} />}
      {sheet === "new" && <ProductForm onClose={() => setSheet("")} onSaved={(p) => { setSheet(""); setPicked(p.id); setOpen(true); }} />}
      {sheet === "lists" && <ListsSheet onClose={() => setSheet("")} />}
      {sheet === "receive" && <ReceiveSheet onClose={() => setSheet("")} />}
    </div>
  );
}

function Detail({ p, back }: { p: Product; back: () => void }) {
  const { owner, toast } = useApp();
  const [sheet, setSheet] = useState<"" | "edit" | "receive" | "count">("");
  const [note, setNote] = useState(p.notes ?? "");
  const { send, busy, error } = useSubmit();
  const value = fromApi(p.stock_value);
  return (
    <aside className="panel">
      <div className="phead"><Back onClick={back} /><div><h2><ProductName name={p.title} grade={p.grade} /></h2><span className="sm mute">{p.packs.map((k) => `${k.name} فيها ${k.size}`).join("، ") || p.unit}</span></div>
        {owner && <button className="chip" onClick={() => setSheet("edit")}>تعديل</button>}</div>
      <div className="pbody">
        <div className="row" style={{ justifyContent: "center", gap: 24 }}><Can p={p} /><div><span className="total"><Num v={p.stock} /></span><br /><span className={p.stock <= p.low_stock_at ? "bad" : "mute"}>{p.stock <= p.low_stock_at ? "قليل، اطلب الآن" : "متوفر"}</span></div></div>
        <dl className="facts">{(Object.keys(TIERS) as Tier[]).map((t) => <div key={t}><dt>{TIERS[t]}</dt><dd>{p[`${t}_price`] ? <Money m={fromApi(p[`${t}_price`])} /> : "بلا سعر"}</dd></div>)}
          {owner && p.stock > 0 && <><div><dt>متوسط التكلفة</dt><dd><Money m={Math.round(value / p.stock)} /></dd></div><div><dt>قيمة الموجود</dt><dd><Money m={value} /></dd></div></>}</dl>
        {owner && <Picture p={p} />}
        {owner && <div className="note"><label htmlFor="note"><b>ملاحظات لك وحدك</b></label><textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="اكتب ما تريد تذكّره. لا يراها البائع ولا تُطبع." />
          {note !== (p.notes ?? "") && <button className="chip" disabled={busy} onClick={() => void send(`products/${p.id}/`, { notes: note }, () => toast("حُفظت الملاحظة"), "PATCH")}>احفظ الملاحظة</button>}{error && <p className="err">{error}</p>}</div>}
      </div>
      {owner && <div className="pfoot"><div className="pair"><button className="btn gold" disabled={!p.is_active} onClick={() => setSheet("receive")}>وصلت بضاعة</button><button className="btn" onClick={() => setSheet("count")}>جرد</button></div></div>}
      {sheet === "edit" && <ProductForm product={p} onClose={() => setSheet("")} onSaved={() => setSheet("")} />}
      {sheet === "receive" && <ReceiveSheet start={p} onClose={() => setSheet("")} />}
      {sheet === "count" && <CountSheet p={p} onClose={() => setSheet("")} />}
    </aside>
  );
}

function Picture({ p }: { p: Product }) {
  const { reload, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(file: File | null) {
    setBusy(true); setError("");
    const body = new FormData();
    if (file) body.append("image", file);
    try {
      await api(`products/${p.id}/image/`, file ? "POST" : "DELETE", file ? body : undefined);
      toast(file ? "حُفظت الصورة" : "حُذفت الصورة");
      await reload().catch(() => undefined);
    } catch (e) { setError((e as ApiError).message); }
    setBusy(false);
  }
  return <div className="acts center-row"><label className="chip filepick" aria-disabled={busy}>{busy ? "لحظة…" : p.image ? "غيّر الصورة" : "أضف صورة"}<input type="file" accept="image/*" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void change(f); }} /></label>
    {p.image && <button className="chip" disabled={busy} onClick={() => void change(null)}>احذف الصورة</button>}{error && <p className="err">{error}</p>}</div>;
}

function CountSheet({ p, onClose }: { p: Product; onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("جرد");
  function submit() {
    const n = parseCount(counted);
    if (n === null) return setError("اكتب العدد الموجود.");
    void send("adjustments/", { product: p.id, counted: n, reason }, () => { toast("عُدّل المخزون"); onClose(); });
  }
  return <Sheet title="جرد" onClose={onClose} locked={busy || locked}><Form error={error} busy={busy} locked={locked} button="احفظ العدد" onSubmit={submit}>
    <p><ProductName name={p.title} grade={p.grade} />. في النظام الآن <Num v={p.stock} /> {p.unit}.</p>
    <Field label={`كم ${p.unit} عددت؟`} value={counted} set={setCounted} count className="big" autoFocus /><Field label="السبب" value={reason} set={setReason} /></Form></Sheet>;
}

function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (p: Product) => void }) {
  const { send, busy, error, setError } = useSubmit();
  const pack = product?.packs[0];
  const [f, setF] = useState({
    name: product?.name ?? "", brand: product?.brand_id ?? "", grade: product?.grade_id ?? "", unit: product?.unit ?? "عبوة", retail: editable(product?.retail_price ?? null),
    wholesale: editable(product?.wholesale_price ?? null), bulk: editable(product?.bulk_price ?? null), low: String(product?.low_stock_at ?? 5),
    packName: pack?.name ?? "كرتونة", packSize: pack ? String(pack.size) : "", notes: product?.notes ?? "", active: product?.is_active === false ? "no" : "yes",
  });
  const set = (key: keyof typeof f) => (value: string) => setF((old) => ({ ...old, [key]: value }));
  function submit() {
    if (!f.name.trim()) return setError("اكتب اسم المنتج.");
    const prices: Record<string, string | null> = {};
    for (const t of ["retail", "wholesale", "bulk"] as const) {
      const m = f[t].trim() ? parseMoney(f[t]) : null;
      if (f[t].trim() && !m) return setError(`سعر ${TIERS[t]} رقم أكبر من صفر، أو اتركه فارغاً.`);
      prices[`${t}_price`] = m === null ? null : toApi(m);
    }
    const low = parseCount(f.low || "0"), size = f.packSize.trim() ? parseCount(f.packSize) : 0;
    if (low === null) return setError("حد التنبيه عدد صحيح.");
    if (size === null || size === 1) return setError("عدد العبوة الكبيرة 2 أو أكثر، أو اتركه فارغاً.");
    // Only the first large pack is edited here; any others stay as they are.
    const packs = [...(size ? [{ name: f.packName.trim() || "كرتونة", size }] : []), ...(product?.packs.slice(1).map(({ name, size }) => ({ name, size })) ?? [])];
    void send<Product>(product ? `products/${product.id}/` : "products/",
      { name: f.name, brand_id: f.brand || null, grade_id: f.grade || null, unit: f.unit.trim() || "عبوة", ...prices, low_stock_at: low, packs, is_active: f.active === "yes", ...(product ? {} : { notes: f.notes }) }, onSaved, product ? "PATCH" : "POST");
  }
  return <Sheet title={product ? "تعديل المنتج" : "منتج جديد"} onClose={onClose} locked={busy}><Form error={error} busy={busy} button={product ? "احفظ" : "أضف المنتج"} onSubmit={submit}>
    <div className="pair"><PickLabel list="brands" value={f.brand} set={set("brand")} /><PickLabel list="grades" value={f.grade} set={set("grade")} /></div>
    <Field label="اسم المنتج (بدون اسم الشركة)" value={f.name} set={set("name")} placeholder="مثلاً: Helix Ultra" autoFocus />
    <div className="pair"><Field label="يُباع بـ" value={f.unit} set={set("unit")} placeholder="عبوة" maxLength={30} />
      <Field label="سعر التجزئة" value={f.retail} set={set("retail")} money /><Field label="سعر الجملة" value={f.wholesale} set={set("wholesale")} money />
      <Field label="جملة الجملة" value={f.bulk} set={set("bulk")} money /><Field label="نبّهني عند" value={f.low} set={set("low")} count />
      <Field label="العبوة الكبيرة" value={f.packName} set={set("packName")} maxLength={30} /><Field label="كم فيها؟" value={f.packSize} set={set("packSize")} count placeholder="6" /></div>
    {product ? <Choice label="المنتج" value={f.active} set={set("active")} options={[["yes", "يُباع"], ["no", "موقوف"]]} />
      : <label className="f" htmlFor="pnotes">ملاحظات لك وحدك<textarea id="pnotes" rows={3} value={f.notes} onChange={(e) => set("notes")(e.target.value)} /></label>}
  </Form></Sheet>;
}

type Draft = { key: number; product: string; pack: string; packs: string; price: string };

function ReceiveSheet({ start, onClose }: { start?: Product; onClose: () => void }) {
  const { products, parties, toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const suppliers = parties.filter((p) => p.is_supplier && p.is_active);
  const active = products.filter((p) => p.is_active);
  const [from, setFrom] = useState(suppliers[0]?.id ?? "");
  const [paid, setPaid] = useState("0");
  const [account, setAccount] = useState("cash");
  const [freight, setFreight] = useState("");
  const [freightAccount, setFreightAccount] = useState("cash");
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState("");
  const blank = (key: number): Draft => ({ key, product: (key === 0 && start?.id) || active[0]?.id || "", pack: "", packs: "", price: "" });
  const [lines, setLines] = useState<Draft[]>([blank(0)]);
  const edit = (key: number, change: Partial<Draft>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...change } : l)));
  const total = lines.reduce((t, l) => t + (parseCount(l.packs) ?? 0) * (parseMoney(l.price) ?? 0), 0);
  function submit() {
    if (lines.some((l) => !parseCount(l.packs) || !parseMoney(l.price))) return setError("اكتب العدد والسعر لكل صنف.");
    const money = from ? parseMoney(paid) : 0;
    if (money === null || money > total) return setError(`المدفوع لا يزيد على ${plain(total)}.`);
    const extra = from && freight.trim() ? parseMoney(freight) : 0;
    if (extra === null) return setError("مصاريف الشحنة رقم، أو اتركها فارغة.");
    const body = lines.map((l) => ({ product: l.product, pack_id: l.pack || null, packs: parseCount(l.packs), unit_price: toApi(parseMoney(l.price)!) }));
    void send<Doc>(from ? "purchases/" : "opening-stock/", { ...(from ? { party: from, paid: toApi(money), account, freight: toApi(extra), freight_account: freightAccount } : {}), lines: body, notes, ...(date !== today() ? { date } : {}) },
      () => { toast("دخلت البضاعة للمخزن"); onClose(); });
  }
  return <Sheet title="وصلت بضاعة" onClose={onClose} locked={busy || locked}><Form error={error} busy={busy} locked={locked} button="أدخل البضاعة" onSubmit={submit}>
    <Choice label="من أين؟" value={from} set={setFrom} options={[...suppliers.map((s): [string, string] => [s.id, s.name]), ["", "كانت عندي قبل النظام"]]} />
    {!suppliers.length && <p className="mute sm">لتسجيل شراء من مورد، أضفه أولاً من شاشة الحسابات.</p>}
    {lines.map((l) => { const p = products.find((x) => x.id === l.product); return <div className="pline" key={l.key}>
      <Choice label="الصنف" value={l.product} set={(v) => edit(l.key, { product: v, pack: "" })} options={active.map((x): [string, string] => [x.id, `${x.title} ${x.grade}`.trim()])} />
      {!!p?.packs.length && <div style={{ gridColumn: "1/-1" }}><Choice label="بالـ" value={l.pack} set={(v) => edit(l.key, { pack: v })} options={[["", p.unit], ...p.packs.map((k): [string, string] => [k.id, `${k.name} (${k.size})`])]} /></div>}
      <Field label="كم؟" value={l.packs} set={(v) => edit(l.key, { packs: v })} count /><Field label="سعر الواحدة" value={l.price} set={(v) => edit(l.key, { price: v })} money />
      {lines.length > 1 && <button type="button" className="link" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>احذف الصنف</button>}</div>; })}
    <button type="button" className="btn" onClick={() => setLines([...lines, blank(Math.max(...lines.map((l) => l.key)) + 1)])}>+ صنف آخر</button>
    <div className="row"><span>المجموع</span><span className="total"><Money m={total} /></span></div>
    {from && <div className="pair"><Field label="دفعت الآن" value={paid} set={setPaid} money /><Choice label="طريقة الدفع" value={account} set={setAccount} options={ACCOUNTS} /></div>}
    {from && <div className="pair"><Field label="نقل وجمارك وتنزيل (اختياري)" value={freight} set={setFreight} money placeholder="0" /><Choice label="دُفعت من" value={freightAccount} set={setFreightAccount} options={PLACES} /></div>}
    {from && !!parseMoney(freight) && <p className="sm mute">تتوزع على الأصناف وتدخل في تكلفتها، ولا تُضاف لحساب المورد.</p>}
    <div className="pair"><WhenField value={date} set={setDate} /><Field label="ملاحظة (اختياري)" value={notes} set={setNotes} placeholder="رقم فاتورة المورد" /></div>
  </Form></Sheet>;
}
