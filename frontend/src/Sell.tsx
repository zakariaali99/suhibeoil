import { useEffect, useState, type ReactNode } from "react";
import type { Doc, Party, Tier } from "./api";
import { TIERS, useApp, useSubmit } from "./app-context";
import { addToCart, cartLines, cartTotal, EMPTY, packPrice, setPacks, setParty, setTier, unitCost, unitPrice, unitsInCart, type Cart, type CartLine } from "./cart";
import { fromApi, normalizeName, parseCount, parseMoney, plain, toApi, today, type Mills } from "./money";
import { useBackButton } from "./phone";
import { useFilters } from "./Catalogue";
import { PartyForm } from "./PartyForm";
import { ACCOUNTS, Back, Can, Choice, Field, Form, Icon, Money, Num, ProductName, Search, Sheet, WhenField, useCheck } from "./ui";

function storedCart(): Cart {
  try {
    const cart = JSON.parse(sessionStorage.getItem("cart") ?? "") as Cart;
    return Array.isArray(cart.items) && cart.tier in TIERS ? cart : EMPTY;
  } catch { return EMPTY; }
}

export function Sell({ nav }: { nav: ReactNode }) {
  const { products, parties, owner, toast, openDoc } = useApp();
  const [cart, setCart] = useState<Cart>(storedCart);
  const [open, setOpen] = useState(false);
  const [emptying, setEmptying] = useState(false);
  const [sheet, setSheet] = useState<"" | "who" | "pay" | "new">("");
  const [after, setAfter] = useState<"" | "pay">("");
  const [pricing, setPricing] = useState<CartLine | null>(null);
  useEffect(() => { try { sessionStorage.setItem("cart", JSON.stringify(cart)); } catch { /* private window */ } }, [cart]);

  useBackButton(open, () => setOpen(false));

  const lines = cartLines(cart, products);
  const total = cartTotal(lines);
  const party = parties.find((p) => p.id === cart.party) ?? null;
  const active = products.filter((p) => p.is_active);
  const { q, setQ, shown: found, company, viscosity } = useFilters(active);
  const shown = [...found].sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0));
  const unpriced = lines.find((l) => l.price === null);
  const oversold = lines.find((l) => unitsInCart(lines, l.product.id) > l.product.stock);
  const stopped = lines.find((l) => !l.product.is_active);
  const problem = unpriced ? `لا يوجد سعر ${TIERS[cart.tier]} لـ${unpriced.product.title}.`
    : oversold ? `المتوفر من ${oversold.product.title} هو ${oversold.product.stock} فقط.`
      : stopped ? `${stopped.product.title} موقوف.` : "";
  const count = lines.reduce((n, l) => n + l.item.packs, 0);

  function add(line: { product: CartLine["product"]; pack: CartLine["pack"] }, by: number) {
    const left = line.product.stock - unitsInCart(lines, line.product.id);
    if (by > 0 && left < (line.pack?.size ?? 1)) return toast(`ما بقي من ${line.product.title} إلا ${left} ${line.product.unit}`);
    setCart(addToCart(cart, line.product.id, line.pack?.id ?? null, by));
  }
  function setCount(line: CartLine, packs: number) {
    const others = unitsInCart(lines, line.product.id) - line.size * line.item.packs;
    const most = Math.floor((line.product.stock - others) / line.size);
    if (packs > most) toast(`المتوفر ${most} فقط`);
    setCart(setPacks(cart, line.item, Math.max(1, Math.min(packs, most))));
  }
  function choose(p: Party | null) { setCart((c) => setParty(c, p)); setSheet(after); setAfter(""); }

  return (
    <div className={"app selling" + (open ? " open" : "")}>
      {nav}
      <main className="main"><div className="wrap">
        <div className="top hide-phone"><h1>بيع جديد</h1></div>
        <div className="who">
          <button className="cust" onClick={() => setSheet("who")}><Icon name="user" /><span><b>{party?.name ?? "زبون عابر"}</b>
            <span className="sm mute">{party ? <BalanceText party={party} /> : "اضغط لاختيار زبون"}</span></span></button>
          <div className="seg" role="group" aria-label="نوع السعر">{(Object.keys(TIERS) as Tier[]).map((t) => (
            <button key={t} aria-pressed={cart.tier === t} onClick={() => setCart(setTier(cart, t))}>{TIERS[t]}</button>))}</div>
        </div>
        <div className="finder"><div className="inline"><Search value={q} set={setQ} label="ابحث: 5W-30 أو شل" />{company}</div>{viscosity}</div>
        {shown.length ? <div className="grid">{shown.map((p) => {
          const used = unitsInCart(lines, p.id), left = p.stock - used, price = unitPrice(p, cart.tier);
          return (
            <div key={p.id} className={"prod" + (used ? " in" : "")}>
              {used > 0 && <span className="count">{used}</span>}
              <span className={"left" + (left <= p.low_stock_at ? " low" : "")}>{left > 0 ? <>باقي <Num v={left} /></> : "خلص"}</span>
              <button className="tap" disabled={left < 1 || price === null} onClick={() => add({ product: p, pack: null }, 1)} aria-label={`أضف ${p.unit} ${p.title} ${p.grade}`}>
                <Can p={p} /><b>{p.image ? <ProductName name={p.title} grade={p.grade} /> : p.title}</b><span className="price">{price === null ? <span className="sm bad">بلا سعر {TIERS[cart.tier]}</span> : <Money m={price} />}</span><span className="inl sm">{p.grade && <><bdi dir="ltr">{p.grade}</bdi> · </>}<span className={left <= p.low_stock_at ? "bad" : "mute"}>{left > 0 ? `باقي ${left}` : "خلص"}</span></span></button>
              {p.packs.map((k) => { const boxPrice = packPrice(p, k, cart.tier); return boxPrice !== null && (
                <button key={k.id} className="box" disabled={left < k.size} onClick={() => add({ product: p, pack: k }, 1)}>+ {k.name} ({k.size}) <Money m={boxPrice} /></button>); })}
            </div>);
        })}</div> : <div className="empty"><Can p={{ grade: "", unit: "", stock: 2, low_stock_at: 2 }} />
          <b>{active.length ? "لا يوجد منتج بهذا الاسم" : "لا توجد منتجات بعد"}</b>{!active.length && <span>أضف منتجاتك من شاشة البضاعة.</span>}</div>}
      </div></main>
      <div style={{ display: "contents" }}>{count > 0 && <button className="bar" onClick={() => setOpen(true)}><span>الفاتورة ({count})</span><Money m={total} /></button>}</div>
      <aside className="panel">
        <div className="phead"><Back onClick={() => setOpen(false)} /><div><h2>الفاتورة</h2><span className="sm mute">{party?.name ?? "زبون عابر"}، سعر {TIERS[cart.tier]}</span></div>
          {count > 0 && (emptying ? <><button className="chip" onClick={() => setEmptying(false)}>لا</button><button className="chip bad" onClick={() => { setCart(EMPTY); setOpen(false); setEmptying(false); }}>نعم، فرّغ</button></>
            : <button className="chip" onClick={() => setEmptying(true)}>تفريغ</button>)}</div>
        <div className="pbody">{lines.map((l) => (
          <div className="item" key={l.product.id + (l.pack?.id ?? "")}><Can p={l.product} />
            <div><b><ProductName name={l.product.title} grade={l.product.grade} /></b><div className="sm mute">{l.pack && <>{l.pack.name} <Num v={l.size} />، </>}{l.price !== null && <Money m={l.price} />}
              {owner && <button className="link sm" onClick={() => setPricing(l)}>غيّر السعر</button>}</div></div>
            <b><Money m={l.total} /></b>
            <div className="step"><button aria-label="زيادة" onClick={() => add(l, 1)}>+</button><Count value={l.item.packs} set={(n) => setCount(l, n)} /><button aria-label={l.item.packs > 1 ? "نقص" : "حذف"} onClick={() => add(l, -1)}>−</button></div>
          </div>))}
          {!lines.length && <div className="empty"><Can p={{ grade: "5W-30", unit: "", stock: 4, low_stock_at: 2 }} /><b>الفاتورة فارغة</b><span>اضغط على أي منتج ليدخل هنا.</span></div>}</div>
        <div className="pfoot">{problem && <p className="warn">{problem}</p>}<div className="row"><span>المجموع</span><span className="total"><Money m={total} /></span></div>
          <button className="btn gold" disabled={!count || !!problem} onClick={() => setSheet("pay")}>كمّل البيع</button></div>
      </aside>
      {sheet === "who" && <Sheet title="لمن تبيع؟" onClose={() => { setSheet(""); setAfter(""); }}><WhoList choose={choose} /><button className="btn" onClick={() => setSheet("new")}>+ زبون جديد</button></Sheet>}
      {sheet === "new" && <PartyForm customer onClose={() => setSheet("who")} onSaved={choose} />}
      {pricing && <PriceSheet line={pricing} tier={cart.tier} onClose={() => setPricing(null)} save={(price) => {
        setCart({ ...cart, items: cart.items.map((i) => (i.product === pricing.item.product && i.pack === pricing.item.pack ? { ...i, price } : i)) }); setPricing(null);
      }} />}
      {sheet === "pay" && <PaySheet cart={cart} setCart={setCart} lines={lines} total={total} party={party} onClose={() => setSheet("")}
        pick={() => { setAfter("pay"); setSheet("who"); }}
        done={(doc) => { setCart(EMPTY); setSheet(""); setOpen(false); openDoc(doc.id); toast("تم البيع"); }} />}
    </div>
  );
}

/** Typed, because nobody taps + fifty times for a wholesale order. */
function Count({ value, set }: { value: number; set: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => { const n = parseCount(draft ?? ""); if (n && n !== value) set(n); setDraft(null); };
  return <input className="cnt n" inputMode="numeric" aria-label="العدد" value={draft ?? value} onFocus={(e) => e.target.select()}
    onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

export function BalanceText({ party }: { party: Party }) {
  const b = fromApi(party.balance);
  return b > 0 ? <>عليه <Money m={b} /></> : b < 0 ? <>له <Money m={-b} /></> : <>حسابه خالص</>;
}

function WhoList({ choose }: { choose: (p: Party | null) => void }) {
  const { parties } = useApp();
  const [q, setQ] = useState("");
  const shown = parties.filter((p) => p.is_customer && p.is_active && normalizeName(p.name + " " + (p.phone ?? "")).includes(normalizeName(q)));
  return <><Search value={q} set={setQ} label="ابحث بالاسم أو الهاتف" /><div className="list">
    <button className="li" onClick={() => choose(null)}><span className="av">؟</span><span className="g"><b>زبون عابر</b><span className="sm mute">بدون اسم، يدفع الآن</span></span></button>
    {shown.map((p) => <button key={p.id} className="li" onClick={() => choose(p)}><span className="av">{p.name[0]}</span><span className="g"><b>{p.name}</b><span className="sm mute">{TIERS[p.tier]}</span></span><span className="sm"><BalanceText party={p} /></span></button>)}
  </div></>;
}

/** What the line would cost the shop, so a price under it is never typed by accident. */
const lineCost = (l: CartLine) => { const c = unitCost(l.product); return c === null ? null : c * l.size; };
const belowCost = (lines: CartLine[]) => lines.filter((l) => { const c = lineCost(l); return c !== null && l.price !== null && l.price < c; });

function PriceSheet({ line, tier, onClose, save }: { line: CartLine; tier: Cart["tier"]; onClose: () => void; save: (price: Mills) => void }) {
  const [value, setValue] = useState(line.price === null ? "" : String(line.price / 1000));
  const [error, setError] = useState("");
  const m = parseMoney(value), cost = lineCost(line), usual = packPrice(line.product, line.pack, tier);
  const check = useCheck(!m ? "" : cost !== null && m < cost ? `هذا أقل من التكلفة (${plain(cost)})، تبيع بخسارة. متأكد؟`
    : usual !== null && m > usual * 3 ? `هذا أكثر من ثلاثة أضعاف السعر المعتاد (${plain(usual)}). متأكد؟` : "");
  return <Sheet title="غيّر السعر" onClose={onClose}><Form error={error} busy={false} warning={check.shown} button="احفظ السعر" onSubmit={() => { if (!m) return setError("اكتب سعراً أكبر من صفر."); setError(""); if (check.ok()) save(m); }}>
    <p><ProductName name={line.product.title} grade={line.product.grade} /> لهذه الفاتورة فقط.</p>
    <Field label={`سعر ${line.pack?.name ?? line.product.unit}`} value={value} set={setValue} money className="big" autoFocus />
    {cost !== null && <p className="sm mute">تكلفته عليك <Money m={cost} /></p>}</Form></Sheet>;
}

const MODES = [["all", "دفع المبلغ كله", "الفاتورة خالصة"], ["part", "دفع جزء", "والباقي على حسابه"], ["none", "على الحساب", "لم يدفع شيئاً الآن"]] as const;

function PaySheet({ cart, setCart, lines, total: full, party, onClose, pick, done }: {
  cart: Cart; setCart: (c: Cart) => void; lines: CartLine[]; total: Mills; party: Party | null; onClose: () => void; pick: () => void; done: (doc: Doc) => void;
}) {
  const { send, busy, locked, error, setError } = useSubmit();
  const { owner } = useApp();
  const [off, setOff] = useState(cart.discount ? String(cart.discount / 1000) : "");
  const [notes, setNotes] = useState(cart.notes ?? "");
  const [extra, setExtra] = useState(!!(cart.discount || cart.notes));
  const discount = off.trim() ? parseMoney(off) : 0;
  const total = full - (discount ?? 0);
  const [mode, setMode] = useState<"all" | "part" | "none">(cart.paid === undefined || cart.paid >= total ? "all" : cart.paid ? "part" : "none");
  const [typed, setTyped] = useState(cart.paid ? String(cart.paid / 1000) : "");
  const [date, setDate] = useState(cart.date ?? today());
  const [account, setAccount] = useState("cash");
  const paid = mode === "all" ? total : mode === "none" ? 0 : parseMoney(typed);
  const needsName = mode !== "all" && !party;
  const losing = owner ? belowCost(lines) : [];
  const check = useCheck(losing.length ? `${losing.map((l) => l.product.title).join("، ")} ${losing.length > 1 ? "سعرها" : "سعره"} أقل من التكلفة، تبيع بخسارة. متأكد؟`
    : discount && total < lines.reduce((t, l) => t + (lineCost(l) ?? 0) * l.item.packs, 0) ? "بعد الخصم صارت الفاتورة أقل من تكلفة البضاعة. متأكد؟" : "");
  // What was typed here survives going back to the invoice or choosing the customer.
  const keep = () => setCart({ ...cart, discount: discount || undefined, notes: notes || undefined });
  function submit() {
    if (needsName) return setError("اختر اسم الزبون ليُسجّل الباقي عليه.");
    if (discount === null || discount >= full) return setError(`الخصم رقم أقل من ${plain(full)}، أو اتركه فارغاً.`);
    if (paid === null || (mode === "part" && (paid <= 0 || paid >= total))) return setError(`اكتب مبلغاً أكبر من صفر وأقل من ${plain(total)}.`);
    if (!check.ok()) return setError("");
    // Prices the buyer was told: if the owner changed one meanwhile, the server total must not differ silently.
    void send<Doc>("sales/", {
      party: party?.id ?? null, tier: cart.tier, paid: toApi(paid), account, expected_total: toApi(total), discount: toApi(discount), notes, ...(owner && date !== today() ? { date } : {}),
      lines: lines.map((l) => ({ product: l.product.id, pack_id: l.pack?.id ?? null, packs: l.item.packs, ...(l.item.price === undefined ? {} : { unit_price: toApi(l.item.price) }) })),
    }, done);
  }
  return (
    <Sheet title="كيف دفع؟" onClose={() => { keep(); onClose(); }} locked={busy || locked}>
      <div className="row"><span>{party?.name ?? "زبون عابر"}</span><span className="total"><Money m={total} /></span></div>
      {!!discount && <p className="sm mute">بعد خصم <Money m={discount} /> من <Money m={full} /></p>}
      <Form error={error} busy={busy} locked={locked} warning={check.shown} button="سجّل البيع" onSubmit={submit}>
        <div className="modes">{MODES.map(([key, name, hint]) => <button type="button" key={key} className="opt" aria-pressed={mode === key} onClick={() => { setMode(key); setError(""); }}><i /><span><b>{name}</b><span className="sm mute">{hint}</span></span></button>)}</div>
        {mode === "part" && <Field label="كم دفع؟" value={typed} set={setTyped} money className="big" placeholder="0" autoFocus />}
        {mode !== "none" && <Choice label="طريقة الدفع" value={account} set={setAccount} options={ACCOUNTS} />}
        {needsName ? <><p className="err">اختر اسم الزبون ليُسجّل الباقي عليه.</p><button type="button" className="btn" onClick={() => { keep(); pick(); }}>اختر الزبون</button></>
          : mode !== "all" && <div className="row"><span>يبقى عليه من هذه الفاتورة</span><b className="bad"><Money m={Math.max(0, total - (paid ?? 0))} /></b></div>}
        {mode !== "all" && party && fromApi(party.balance) < 0 && <p className="sm good">له رصيد <Money m={-fromApi(party.balance)} />، يُخصم من الباقي تلقائياً.</p>}
        {owner && (extra ? <div className="pair"><Field label="خصم على الفاتورة" value={off} set={setOff} money placeholder="0" /><Field label="ملاحظة (اختياري)" value={notes} set={setNotes} /></div>
          : <button type="button" className="link" onClick={() => setExtra(true)}>خصم أو ملاحظة على الفاتورة</button>)}
        <WhenField value={date} set={setDate} />
      </Form>
    </Sheet>
  );
}
