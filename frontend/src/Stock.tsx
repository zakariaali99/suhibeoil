import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type ApiError, type Doc, type Move, type Product, type Tier } from "./api";
import { TIERS, useApp, usePosition, useSubmit } from "./app-context";
import { unitCost } from "./cart";
import { DeleteButton } from "./Delete";
import { ListsSheet, matchesProduct, PickLabel, useFilters } from "./Catalogue";
import { editable, fromApi, parseCount, parseMoney, plain, toApi, today } from "./money";
import { useBackButton } from "./phone";
import { ACCOUNTS, Back, Can, Choice, Field, Form, Money, Num, Picker, ProductName, Search, Sheet, WhenField, PLACES, shortOf, useCheck } from "./ui";

const urgency = (p: Product) => (p.stock - p.low_stock_at) / Math.max(1, p.low_stock_at);

export function Stock({ nav }: { nav: ReactNode }) {
  const { products, owner } = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useBackButton(open, () => setOpen(false));
  const [sheet, setSheet] = useState<"" | "new" | "receive" | "lists">("");
  const { q, setQ, shown: found, filter, panel } = useFilters(products);
  const shown = [...found].sort((a, b) => Number(b.is_active) - Number(a.is_active) || urgency(a) - urgency(b));
  const product = products.find((p) => p.id === (picked ?? shown[0]?.id));
  return (
    <div className={"app" + (product ? "" : " solo") + (open ? " open" : "")}>
      {nav}
      <main className="main"><div className="wrap">
        <div className="top"><h1>المنتجات</h1>{owner && <div className="acts"><button className="chip on" onClick={() => setSheet("receive")}>وصلت بضاعة</button><button className="chip" onClick={() => setSheet("new")}>+ منتج جديد</button><button className="chip" onClick={() => setSheet("lists")}>الشركات واللزوجات</button></div>}</div>
        <div className="finder"><div className="inline"><Search value={q} set={setQ} label="ابحث في البضاعة" />{filter}</div>{panel}</div>
        <div className="list">{shown.map((p) => (
          <button key={p.id} className={"li" + (p.id === product?.id ? " on" : "")} onClick={() => { setPicked(p.id); setOpen(true); }}><Can p={p} />
            <span className="g"><b><ProductName name={p.title} grade={p.grade} /></b><span className="mute sm">{p.retail_price ? <>تجزئة <Money m={fromApi(p.retail_price)} /></> : "بلا سعر تجزئة"}</span></span>
            <span className="end"><span className="amt"><Num v={p.stock} /></span><br /><span className={"sm " + (p.is_active && p.stock <= p.low_stock_at ? "bad" : "mute")}>{!p.is_active ? "موقوف" : p.stock <= p.low_stock_at ? "اطلب الآن" : p.unit}</span></span></button>))}
          {!shown.length && <p className="li mute">{q ? "لا يوجد منتج بهذا الاسم." : products.length ? "لا منتج بهذا الاختيار." : "لا توجد منتجات بعد. أضف أول منتج."}</p>}</div>
      </div></main>
      {product && <Detail key={product.id} p={product} shown={open} back={() => setOpen(false)} />}
      {sheet === "new" && <ProductForm onClose={() => setSheet("")} onSaved={(p) => { setSheet(""); setPicked(p.id); setOpen(true); }} />}
      {sheet === "lists" && <ListsSheet onClose={() => setSheet("")} />}
      {sheet === "receive" && <ReceiveSheet onClose={() => setSheet("")} />}
    </div>
  );
}

const SIGN: Record<string, string> = { sale: "بيع", sale_return: "مرتجع بيع", purchase: "شراء", purchase_return: "مرتجع شراء", opening_stock: "رصيد أول", adjustment: "جرد", price_fix: "تصحيح سعر" };

function Detail({ p, shown, back }: { p: Product; shown: boolean; back: () => void }) {
  const { owner, toast, openDoc, version } = useApp();
  const [sheet, setSheet] = useState<"" | "edit" | "receive" | "count">("");
  const [note, setNote] = useState(p.notes ?? "");
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [all, setAll] = useState(false);
  const { send, busy, error } = useSubmit();
  const value = fromApi(p.stock_value);
  useEffect(() => {
    if (!owner || !shown && matchMedia("(max-width:860px)").matches) return;
    let live = true;
    api<Move[]>(`products/${p.id}/moves/`).then((m) => live && setMoves(m), () => live && setMoves([]));
    return () => { live = false; };
  }, [p.id, owner, version, shown]);
  return (
    <aside className="panel">
      <div className="phead"><Back onClick={back} /><div><h2><ProductName name={p.title} grade={p.grade} /></h2><span className="sm mute">{p.packs.map((k) => `${k.name} فيها ${k.size}`).join("، ") || p.unit}</span></div>
        {owner && <button className="chip" onClick={() => setSheet("edit")}>تعديل</button>}</div>
      <div className="pbody">
        <div className="row" style={{ justifyContent: "center", gap: 24 }}><Can p={p} /><div><span className="total"><Num v={p.stock} /></span><br /><span className={p.stock <= p.low_stock_at ? "bad" : "mute"}>{p.stock <= p.low_stock_at ? "قليل، اطلب الآن" : "متوفر"}</span></div></div>
        <dl className="facts">{(Object.keys(TIERS) as Tier[]).map((t) => <div key={t}><dt>{TIERS[t]}</dt><dd>{p[`${t}_price`] ? <Money m={fromApi(p[`${t}_price`])} /> : "بلا سعر"}</dd></div>)}
          {p.packs.map((k) => (Object.keys(TIERS) as Tier[]).filter((t) => k[`${t}_price`]).map((t) => <div key={k.id + t}><dt>{k.name} {TIERS[t]}</dt><dd><Money m={fromApi(k[`${t}_price`])} /></dd></div>))}
          {owner && p.stock > 0 && <><div><dt>متوسط التكلفة</dt><dd><Money m={Math.round(value / p.stock)} /></dd></div><div><dt>قيمة الموجود</dt><dd><Money m={value} /></dd></div></>}</dl>
        {owner && <Picture p={p} />}
        {owner && <div className="note"><label htmlFor="note"><b>ملاحظات لك وحدك</b></label><textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="اكتب ما تريد تذكّره. لا تُطبع." />
          {note !== (p.notes ?? "") && <button className="chip" disabled={busy} onClick={() => void send(`products/${p.id}/`, { notes: note }, () => toast("حُفظت الملاحظة"), "PATCH")}>احفظ الملاحظة</button>}{error && <p className="err">{error}</p>}</div>}
        {owner && <><h2>حركة الصنف</h2>
          <div className="list">{moves?.slice(0, all ? undefined : 12).map((m, i) => <button key={i} className="li short" onClick={() => openDoc(m.document)}>
            <span className="g"><b>{SIGN[m.kind] ?? m.kind_name} <Num v={m.number} />{m.party && <span className="mute">، {m.party}</span>}</b>
              <span className="sm mute"><span className="n">{m.date}</span>{m.kind !== "adjustment" && m.quantity !== 0 && <>، <Money m={fromApi(m.unit_price)} /> لل{m.pack_name}</>}</span></span>
            <span className="end fix">{m.quantity !== 0 ? <b className={m.quantity > 0 ? "good" : "bad"}><bdi dir="ltr">{m.quantity > 0 ? "+" : ""}{m.quantity}</bdi></b> : <b className="sm">تكلفة <Money m={fromApi(m.value)} /></b>}<span className="sm mute">باقي <Num v={m.left} /></span></span></button>)}
            {moves?.length === 0 && <p className="li mute">لا حركة بعد.</p>}{!moves && <p className="li mute">لحظة…</p>}</div>
          {!all && (moves?.length ?? 0) > 12 && <button className="btn" onClick={() => setAll(true)}>اعرض كل الحركات ({moves!.length})</button>}</>}
      </div>
      {owner && <div className="pfoot"><div className="pair"><button className="btn gold" disabled={!p.is_active} onClick={() => setSheet("receive")}>وصلت بضاعة</button><button className="btn" onClick={() => setSheet("count")}>جرد</button></div></div>}
      {sheet === "edit" && <ProductForm product={p} onClose={() => setSheet("")} onSaved={() => setSheet("")} onDeleted={back} />}
      {sheet === "receive" && <ReceiveSheet start={p} onClose={() => setSheet("")} />}
      {sheet === "count" && <CountSheet p={p} onClose={() => setSheet("")} />}
    </aside>
  );
}

/** Re-encoded on the server: a phone photo becomes small and loses where it was taken. */
async function upload(product: string, file: File | null) {
  const body = new FormData();
  if (file) body.append("image", file);
  return api<Product>(`products/${product}/image/`, file ? "POST" : "DELETE", file ? body : undefined);
}

function Picture({ p }: { p: Product }) {
  const { reload, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(file: File | null) {
    setBusy(true); setError("");
    try {
      await upload(p.id, file);
      toast(file ? "حُفظت الصورة" : "حُذفت الصورة");
      await reload().catch(() => undefined);
    } catch (e) { setError((e as ApiError).message); }
    setBusy(false);
  }
  return <div className="acts center-row"><label className="chip filepick" aria-disabled={busy}>{busy ? "لحظة…" : p.image ? "غيّر الصورة" : "أضف صورة"}<input type="file" accept="image/*" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void change(f); }} /></label>
    {p.image && <button className="chip" disabled={busy} onClick={() => void change(null)}>احذف الصورة</button>}{error && <p className="err">{error}</p>}</div>;
}

function CountSheet({ p, onClose }: { p: Product; onClose: () => void }) {
  const { toast, owner } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("جرد");
  const n = parseCount(counted);
  const gap = n === null ? null : n - p.stock;
  const cost = unitCost(p);
  const big = gap !== null && gap !== 0 && (n === 0 || Math.abs(gap) >= Math.max(5, p.stock / 5));
  const check = useCheck(big ? `الفرق كبير: ${gap! < 0 ? "ناقص" : "زائد"} ${Math.abs(gap!)} ${p.unit}${owner && cost ? `، قيمتها نحو ${plain(Math.abs(gap!) * cost)} د.ل` : ""}. متأكد من العدد؟` : "");
  function submit() {
    if (n === null) return setError("اكتب العدد الموجود.");
    if (!gap) return setError("العدد مطابق، لا حاجة للجرد.");
    if (!check.ok()) return setError("");
    void send("adjustments/", { product: p.id, counted: n, reason }, () => { toast("عُدّل المخزون"); onClose(); });
  }
  return <Sheet title="جرد" onClose={onClose} locked={busy || locked} dirty={!!counted}><Form error={error} busy={busy} locked={locked} warning={check.shown} button="احفظ العدد" onSubmit={submit}>
    <p><ProductName name={p.title} grade={p.grade} />. في النظام الآن <Num v={p.stock} /> {p.unit}.</p>
    <Field label={`كم ${p.unit} عددت؟`} value={counted} set={setCounted} count className="big" autoFocus />
    {gap !== null && <p className={gap < 0 ? "warn" : gap > 0 ? "good" : "mute"}>{gap === 0 ? "مطابق." : <>{gap < 0 ? "ناقص" : "زائد"} <Num v={Math.abs(gap)} /> {p.unit}{owner && cost !== null && <>، قيمتها نحو <Money m={Math.abs(gap) * cost} /></>}</>}</p>}
    <Field label="السبب" value={reason} set={setReason} /></Form></Sheet>;
}

// --- a product: its fields, shared by «منتج جديد» and a new line in «وصلت بضاعة» ---------------

type PackDraft = { key: number; id?: string; name: string; size: string; retail: string; wholesale: string; bulk: string; own: boolean };
type Draft = { name: string; brand: string; grade: string; unit: string; retail: string; wholesale: string; bulk: string; low: string; notes: string; active: string; packs: PackDraft[]; photo: File | null };

function draftOf(product?: Product): Draft {
  return {
    name: product?.name ?? "", brand: product?.brand_id ?? "", grade: product?.grade_id ?? "", unit: product?.unit ?? "عبوة",
    retail: editable(product?.retail_price ?? null), wholesale: editable(product?.wholesale_price ?? null), bulk: editable(product?.bulk_price ?? null),
    low: String(product?.low_stock_at ?? 5), notes: product?.notes ?? "", active: product?.is_active === false ? "no" : "yes", photo: null,
    packs: (product?.packs ?? []).map((k, key) => ({ key, id: k.id, name: k.name, size: String(k.size), retail: editable(k.retail_price), wholesale: editable(k.wholesale_price), bulk: editable(k.bulk_price), own: !!(k.retail_price || k.wholesale_price || k.bulk_price) })),
  };
}

/** The request body, or what to fix first. */
function bodyOf(d: Draft, editing: boolean): { body?: Record<string, unknown>; error?: string } {
  if (!d.name.trim()) return { error: "اكتب اسم المنتج." };
  const price = (text: string, what: string): string | null | Error => {
    if (!text.trim()) return null;
    const m = parseMoney(text);
    return m ? toApi(m) : new Error(`${what} رقم أكبر من صفر، أو اتركه فارغاً.`);
  };
  const prices: Record<string, string | null> = {};
  for (const t of ["retail", "wholesale", "bulk"] as const) {
    const v = price(d[t], `سعر ${TIERS[t]}`);
    if (v instanceof Error) return { error: v.message };
    prices[`${t}_price`] = v;
  }
  const low = parseCount(d.low || "0");
  if (low === null) return { error: "حد التنبيه عدد صحيح." };
  const packs = [];
  for (const k of d.packs) {
    const size = parseCount(k.size);
    if (!k.name.trim()) return { error: "اكتب اسم العبوة الكبيرة، مثلاً كرتونة." };
    if (!size || size < 2) return { error: `عدد ${k.name} 2 أو أكثر.` };
    const own: Record<string, string | null> = {};
    for (const t of ["retail", "wholesale", "bulk"] as const) {
      const v = k.own ? price(k[t], `سعر ${k.name} ${TIERS[t]}`) : null;
      if (v instanceof Error) return { error: v.message };
      own[`${t}_price`] = v;
    }
    packs.push({ name: k.name.trim(), size, ...own });
  }
  if (new Set(packs.map((k) => k.name)).size !== packs.length) return { error: "اسم العبوة مكرر." };
  return { body: { name: d.name, brand_id: d.brand || null, grade_id: d.grade || null, unit: d.unit.trim() || "عبوة", ...prices, low_stock_at: low, packs,
    ...(editing ? { is_active: d.active === "yes" } : { notes: d.notes }) } };
}

function ProductFields({ d, set, editing, photo }: { d: Draft; set: (d: Draft) => void; editing?: boolean; photo?: boolean }) {
  const put = (key: keyof Draft) => (value: string) => set({ ...d, [key]: value });
  const putPack = (key: number, change: Partial<PackDraft>) => set({ ...d, packs: d.packs.map((k) => (k.key === key ? { ...k, ...change } : k)) });
  const next = Math.max(-1, ...d.packs.map((k) => k.key)) + 1;
  return <>
    <div className="pair"><PickLabel list="brands" value={d.brand} set={put("brand")} /><PickLabel list="grades" value={d.grade} set={put("grade")} /></div>
    <Field label="اسم المنتج (بدون اسم الشركة)" value={d.name} set={put("name")} placeholder="مثلاً: هيلكس ألترا" />
    <div className="pair"><Field label="يُباع بـ" value={d.unit} set={put("unit")} placeholder="عبوة" maxLength={30} /><Field label="نبّهني إذا بقي" value={d.low} set={put("low")} count /></div>
    <div className="pair three"><Field label="سعر القطّاعي" value={d.retail} set={put("retail")} money /><Field label="سعر الجملة" value={d.wholesale} set={put("wholesale")} money /><Field label="جملة الجملة" value={d.bulk} set={put("bulk")} money /></div>
    {d.packs.map((k) => <div className="pline" key={k.key}>
      <div className="pair"><Field label="عبوة كبيرة" value={k.name} set={(name) => putPack(k.key, { name })} maxLength={30} placeholder="كرتونة" /><Field label={`كم ${d.unit || "عبوة"} فيها؟`} value={k.size} set={(size) => putPack(k.key, { size })} count placeholder="12" /></div>
      <label className="tick"><input type="checkbox" checked={k.own} onChange={(e) => putPack(k.key, { own: e.target.checked })} /> لها سعر خاص، لا العدد × سعر القطعة</label>
      {k.own && <div className="pair three"><Field label="قطّاعي" value={k.retail} set={(retail) => putPack(k.key, { retail })} money /><Field label="جملة" value={k.wholesale} set={(wholesale) => putPack(k.key, { wholesale })} money /><Field label="جملة الجملة" value={k.bulk} set={(bulk) => putPack(k.key, { bulk })} money /></div>}
      <button type="button" className="link sm" onClick={() => set({ ...d, packs: d.packs.filter((x) => x.key !== k.key) })}>احذف {k.name || "العبوة"}</button></div>)}
    <button type="button" className="btn" onClick={() => set({ ...d, packs: [...d.packs, { key: next, name: d.packs.length ? "طبلية" : "كرتونة", size: "", retail: "", wholesale: "", bulk: "", own: false }] })}>+ {d.packs.length ? "عبوة أكبر (طبلية…)" : "كرتونة"}</button>
    {photo && <label className="chip filepick">{d.photo ? `الصورة: ${d.photo.name}` : "صورة المنتج (اختياري)"}<input type="file" accept="image/*" onChange={(e) => set({ ...d, photo: e.target.files?.[0] ?? null })} /></label>}
    {editing ? <Choice label="المنتج" value={d.active} set={put("active")} options={[["yes", "يُباع"], ["no", "موقوف"]]} />
      : <label className="f">ملاحظات لك وحدك<textarea rows={2} value={d.notes} onChange={(e) => put("notes")(e.target.value)} /></label>}
  </>;
}

function ProductForm({ product, onClose, onSaved, onDeleted }: { product?: Product; onClose: () => void; onSaved: (p: Product) => void; onDeleted?: () => void }) {
  const { toast } = useApp();
  const { send, busy, error, setError } = useSubmit();
  const [d, setD] = useState(() => draftOf(product));
  const [touched, setTouched] = useState(false);
  function submit() {
    const { body, error } = bodyOf(d, !!product);
    if (!body) return setError(error!);
    void send<Product>(product ? `products/${product.id}/` : "products/", body, async (saved) => {
      if (d.photo) await upload(saved.id, d.photo).catch(() => toast("حُفظ المنتج، ولم تُحفظ الصورة. أضفها من صفحته."));
      onSaved(saved);
    }, product ? "PATCH" : "POST");
  }
  return <Sheet title={product ? "تعديل المنتج" : "منتج جديد"} onClose={onClose} locked={busy} dirty={touched}><Form error={error} busy={busy} button={product ? "احفظ" : "أضف المنتج"} onSubmit={submit}>
    <ProductFields d={d} set={(x) => { setD(x); setTouched(true); }} editing={!!product} photo={!product} />
    {!product && <p className="sm mute">وصلتك منه كمية الآن؟ سجّلها من «وصلت بضاعة»، وفيها تضيف المنتج الجديد مع الكمية والصورة مرة واحدة.</p>}
  </Form>{product && <DeleteButton path={`products/${product.id}/`} name={product.title} kind="المنتج" done={() => { onClose(); onDeleted?.(); }} />}</Sheet>;
}

// --- receiving: from a supplier, or what was there before the system ------------------------

type LineDraft = { key: number; product: string; pack: string; packs: string; price: string; draft: Draft };
const OPENING = "opening", NEW = "new";

/** One form for goods that came in, new products included, saved with one press. */
export function ReceiveSheet({ start, onClose }: { start?: Product; onClose: () => void }) {
  const { products, parties, toast } = useApp();
  const position = usePosition();
  const { send, busy, locked, error, setError } = useSubmit();
  const suppliers = parties.filter((p) => p.is_supplier && p.is_active);
  const active = products.filter((p) => p.is_active);
  const [from, setFrom] = useState("");
  const [paid, setPaid] = useState("0");
  const [account, setAccount] = useState("cash");
  const [freight, setFreight] = useState("");
  const [freightAccount, setFreightAccount] = useState("cash");
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState("");
  const [touched, setTouched] = useState(false);
  const [making, setMaking] = useState(false);
  const made = useRef<Record<number, string>>({}); // products already created, so a retry does not create them twice
  const blank = (key: number): LineDraft => ({ key, product: (key === 0 && start?.id) || "", pack: "", packs: "", price: "", draft: draftOf() });
  const [lines, setLines] = useState<LineDraft[]>([blank(0)]);
  const edit = (key: number, change: Partial<LineDraft>) => { setTouched(true); setLines((old) => old.map((l) => (l.key === key ? { ...l, ...change } : l))); };
  const supplier = from !== OPENING;
  const priceOf = (l: LineDraft) => (l.price.trim() === "" ? null : parseMoney(l.price) ?? (/^\s*[0٠]+([.٫][0٠]*)?\s*$/.test(l.price) ? 0 : null));
  const total = lines.reduce((t, l) => t + (parseCount(l.packs) ?? 0) * (priceOf(l) ?? 0), 0);
  const money = supplier ? parseMoney(paid || "0") ?? 0 : 0, extra = supplier ? parseMoney(freight || "0") ?? 0 : 0;
  // A price far from what this product usually costs is most often a slipped finger.
  const odd = lines.flatMap((l) => {
    const p = products.find((x) => x.id === l.product), cost = p && unitCost(p), price = priceOf(l);
    if (!p || !cost || !price) return [];
    const size = p.packs.find((k) => k.id === l.pack)?.size ?? 1, each = price / size;
    return each > cost * 2 || each < cost / 2 ? [`سعر ${p.title} ${plain(price)} بعيد عن تكلفته المعتادة (${plain(cost * size)}).`] : [];
  });
  const short = account === freightAccount ? shortOf(position, account, money + extra) : shortOf(position, account, money) || shortOf(position, freightAccount, extra);
  const check = useCheck([...odd, short].filter(Boolean).join(" "));
  async function submit() {
    if (!from) return setError("اختر المورد، أو «كانت عندي قبل النظام».");
    for (const l of lines) {
      if (!l.product) return setError("اختر الصنف لكل سطر، أو «صنف جديد».");
      if (l.product === NEW && !made.current[l.key]) { const { error } = bodyOf(l.draft, false); if (error) return setError(error); }
      if (!parseCount(l.packs)) return setError("اكتب العدد لكل صنف.");
      if (priceOf(l) === null) return setError("اكتب سعر الشراء لكل صنف. البضاعة المجانية سعرها 0.");
    }
    if (supplier && money > total) return setError(`المدفوع لا يزيد على ${plain(total)}.`);
    if (supplier && freight.trim() && !parseMoney(freight)) return setError("مصاريف الشحنة رقم، أو اتركها فارغة.");
    if (!check.ok()) return setError("");
    setMaking(true); setError("");
    try {
      for (const l of lines.filter((x) => x.product === NEW && !made.current[x.key])) {
        const saved = await api<Product>("products/", "POST", bodyOf(l.draft, false).body);
        made.current[l.key] = saved.id;
        if (l.draft.photo) await upload(saved.id, l.draft.photo).catch(() => toast(`لم تُحفظ صورة ${saved.title}. أضفها من صفحته.`));
      }
    } catch (e) { setMaking(false); return setError((e as ApiError).message); }
    setMaking(false);
    const body = lines.map((l) => ({ product: l.product === NEW ? made.current[l.key] : l.product, pack_id: l.pack || null, packs: parseCount(l.packs), unit_price: toApi(priceOf(l)!) }));
    void send<Doc>(supplier ? "purchases/" : "opening-stock/", { ...(supplier ? { party: from, paid: toApi(money), account, freight: toApi(extra), freight_account: freightAccount } : {}), lines: body, notes, ...(date !== today() ? { date } : {}) },
      () => { toast("دخلت البضاعة للمخزن"); onClose(); });
  }
  const working = busy || making;
  return <Sheet title="وصلت بضاعة" onClose={onClose} locked={working || locked} dirty={touched}><Form error={error} busy={working} locked={locked} warning={check.shown} button={<>أدخل البضاعة{total > 0 && <> <Money m={total} /></>}</>} onSubmit={() => void submit()}>
    <Picker label="من أين؟" value={from} set={(v) => { setFrom(v); setTouched(true); }} placeholder="ابحث عن المورد" first={[{ id: OPENING, name: "كانت عندي قبل النظام", hint: "بضاعة قديمة، لا مورد" }]}
      options={suppliers.map((s) => ({ id: s.id, name: s.name, hint: fromApi(s.balance) < 0 ? <>له علينا <Money m={-fromApi(s.balance)} /></> : undefined }))} />
    {!suppliers.length && <p className="mute sm">لتسجيل شراء من مورد، أضفه أولاً من شاشة الديون.</p>}
    {lines.map((l, i) => { const p = products.find((x) => x.id === l.product); return <div className="pline" key={l.key}>
      <Picker label={lines.length > 1 ? `الصنف ${i + 1}` : "الصنف"} value={l.product} set={(v) => edit(l.key, { product: v, pack: "" })} placeholder="ابحث: 5W-30 أو اسم الصنف"
        first={[{ id: NEW, name: "+ صنف جديد", hint: "تضيفه هنا مع صورته" }]} match={(id, q) => { const x = active.find((y) => y.id === id); return !!x && matchesProduct(x, q); }}
        options={active.map((x) => ({ id: x.id, name: `${x.title} ${x.grade}`.trim(), hint: `عندك ${x.stock} ${x.unit}` }))} />
      {l.product === NEW && !made.current[l.key] && <div className="newp"><ProductFields d={l.draft} set={(draft) => edit(l.key, { draft })} photo /></div>}
      {!!p?.packs.length && <Choice label="بالـ" value={l.pack} set={(v) => edit(l.key, { pack: v })} options={[["", p.unit], ...p.packs.map((k): [string, string] => [k.id, `${k.name} (${k.size})`])]} />}
      <div className="pair"><Field label="كم؟" value={l.packs} set={(v) => edit(l.key, { packs: v })} count /><Field label="سعر شراء الواحدة" value={l.price} set={(v) => edit(l.key, { price: v })} money placeholder="0 إذا مجانية" /></div>
      {lines.length > 1 && <button type="button" className="link" onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>احذف هذا الصنف</button>}</div>; })}
    <button type="button" className="btn" onClick={() => setLines([...lines, blank(Math.max(...lines.map((l) => l.key)) + 1)])}>+ صنف آخر</button>
    <div className="row"><span>المجموع</span><span className="total"><Money m={total} /></span></div>
    {supplier && from && <div className="pair"><Field label="دفعت الآن" value={paid} set={setPaid} money /><Choice label="طريقة الدفع" value={account} set={setAccount} options={ACCOUNTS} /></div>}
    {supplier && from && <div className="pair"><Field label="نقل وجمارك وتنزيل (اختياري)" value={freight} set={setFreight} money placeholder="0" /><Choice label="دُفعت من" value={freightAccount} set={setFreightAccount} options={PLACES} /></div>}
    {supplier && !!extra && <p className="sm mute">تتوزع على الأصناف وتدخل في تكلفتها، ولا تُضاف لحساب المورد.</p>}
    <div className="pair"><WhenField value={date} set={setDate} /><Field label="رقم فاتورة المورد (اختياري)" value={notes} set={setNotes} /></div>
  </Form></Sheet>;
}

