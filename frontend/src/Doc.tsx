import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, type ApiError, type Doc } from "./api";
import { useApp, useSubmit } from "./app-context";
import { cartFromSale } from "./cart";
import { invoiceText, ReceiptSheet } from "./Receipt";
import { fromApi, parseCount, parseMoney, plain, toApi } from "./money";
import { ACCOUNTS, Can, Choice, Field, Form, Money, Num, ProductName, Sheet, Status, copyText } from "./ui";

const RETURNS: Record<string, string> = { sale: "sale-returns/", purchase: "purchase-returns/" };

export function DocSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { owner, toast, parties, products, version, openDoc, openParty, editSale } = useApp();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"" | "void" | "copy" | "return" | "pay">("");
  const [fixing, setFixing] = useState<Doc["lines"][number] | null>(null);
  useEffect(() => {
    let live = true;
    api<Doc>(`documents/${id}/`).then((d) => live && setDoc(d), (e: ApiError) => live && setError(e.message));
    return () => { live = false; };
  }, [id, version]);
  if (!doc) return <Sheet title="لحظة…" onClose={onClose}>{error && <p className="err">{error}</p>}</Sheet>;
  if (mode === "void") return <VoidSheet doc={doc} onClose={() => setMode("")} done={() => { setMode(""); toast("أُلغي"); }} />;
  if (mode === "copy") return <VoidSheet copy doc={doc} onClose={() => setMode("")} done={() => {
    const { cart, missing } = cartFromSale(doc, products, parties.find((p) => p.id === doc.party) ?? null);
    toast(missing ? `${missing} صنف لم يعد موجوداً، أضفه بنفسك` : "أُلغيت. صحّح النسخة وكمّل البيع"); editSale(cart);
  }} />;
  if (mode === "pay" && doc.party) return <ReceiptSheet kind={doc.kind === "purchase" || (doc.kind === "opening_balance" && fromApi(doc.total) < 0) ? "payment" : "receipt"} party={parties.find((p) => p.id === doc.party)} invoice={doc.id} onClose={() => setMode("")} />;
  if (fixing) return <PriceFixSheet doc={doc} line={fixing} onClose={() => setFixing(null)} done={(fix) => { setFixing(null); toast("صُحّح السعر"); openDoc(fix.id); }} />;
  if (mode === "return") return <ReturnSheet doc={doc} onClose={() => setMode("")} done={(back) => { toast("سُجّل المرتجع"); openDoc(back.id); }} />;

  const party = parties.find((p) => p.id === doc.party);
  const total = fromApi(doc.total), left = fromApi(doc.remaining), owed = doc.status !== null, settlements = doc.settlements ?? [];
  const incoming = doc.kind === "sale" || (doc.kind === "opening_balance" && total > 0);
  const returnable = doc.lines.some((l) => l.returned_packs < l.packs);
  const settlementOfWalkIn = !!doc.source && !doc.party;
  const text = [`صهيب للزيوت`, `${doc.kind_name} ${doc.number}، ${doc.date}`, doc.party_name ?? "",
    ...doc.lines.map((l) => `${l.packs} ${l.pack_name} ${l.product_name} ${l.product_grade}: ${plain(fromApi(l.total))}`),
    ...(fromApi(doc.discount) ? [`خصم: ${plain(fromApi(doc.discount))}`] : []), `المجموع: ${plain(total)} د.ل`, ...settlements.map((x) => `${owed ? "" : "عن "}${invoiceText(x)}، ${x.date}: ${plain(fromApi(x.amount))}`),
    owed && !doc.voided_at ? `الباقي: ${plain(left)} د.ل` : ""].filter(Boolean).join("\n");
  const first = doc.lines[0] && products.find((p) => p.id === doc.lines[0].product);
  return (
    <Sheet title={<>{doc.kind_name} <Num v={doc.number} /></>} onClose={onClose}>
      {first && doc.kind === "sale" && !doc.voided_at && <div className="pour"><Can p={first} /></div>}
      {doc.voided_at && <p className="warn">ملغى: {doc.void_reason}</p>}
      <div className="slip">
        <div className="row"><b>{doc.party_name ?? (doc.kind === "sale" ? "زبون عابر" : doc.category)}</b><span className="mute n">{doc.date}</span></div>
        {doc.lines.map((l) => <div className="row" key={l.id}><span><Num v={l.packs} /> {l.pack_name} <ProductName name={l.product_name} grade={l.product_grade} />{doc.kind === "price_fix" && <> بسعر <Money m={fromApi(l.unit_price)} /></>}{l.returned_packs > 0 && <span className="bad sm"> رجع <Num v={l.returned_packs} /></span>}
          {owner && doc.kind === "purchase" && !doc.voided_at && <button className="link sm" onClick={() => setFixing(l)}>صحّح السعر</button>}</span>{doc.kind !== "adjustment" && <Money m={fromApi(l.total)} />}</div>)}
        {fromApi(doc.discount) > 0 && <div className="row"><span>خصم</span><Money m={-fromApi(doc.discount)} /></div>}
        {doc.kind === "price_fix" ? <div className="row"><span>الفرق</span><b><Money m={doc.lines.reduce((a, l) => a + fromApi(l.total), 0)} /></b></div>
          : doc.kind !== "adjustment" && <div className="row"><span>المجموع</span><b><Money m={total} /></b></div>}
        {fromApi(doc.freight) > 0 && <div className="row"><span>نقل وجمارك، ضمن تكلفة البضاعة</span><Money m={fromApi(doc.freight)} /></div>}
        {doc.counted !== null && <div className="row"><span>عُدّ في الدرج</span><b><Money m={fromApi(doc.counted)} /></b></div>}
        {settlements.map((x) => <button className="row setl" key={x.document} onClick={() => openDoc(x.document)}><span>{owed ? "" : "عن "}{invoiceText(x)} <span className="sm mute"><span className="n">{x.date}</span>، {x.created_by}</span></span><b className="good"><Money m={fromApi(x.amount)} /></b></button>)}
        {owed && !doc.voided_at && <><span className="prog" aria-hidden="true"><i style={{ width: `${total ? 100 * (1 - left / Math.abs(total)) : 100}%` }} /></span>
          <div className="row"><span>الباقي</span>{left > 0 ? <b className="bad"><Money m={left} /></b> : <Status status="paid" left={0} />}</div></>}
        {!owed && doc.party && !doc.voided_at && left > 0 && (doc.kind === "receipt" || doc.kind === "payment") && <div className="row"><span>لم يُستعمل بعد، رصيد في الحساب</span><b><Money m={left} /></b></div>}
        {party && <div className="row"><button className="link sm" onClick={() => openParty(party.id)}>حسابه الآن</button><b className={fromApi(party.balance) > 0 ? "good" : fromApi(party.balance) < 0 ? "bad" : ""}>{fromApi(party.balance) > 0 ? "عليه " : fromApi(party.balance) < 0 ? "له " : ""}<Money m={Math.abs(fromApi(party.balance))} /></b></div>}
        {doc.notes && <p className="mute">{doc.notes}</p>}
        <p className="sm mute">سجّلها {doc.created_by}</p>
      </div>
      {owed && !doc.voided_at && left > 0 && party && (owner || incoming) && <button className="btn gold" onClick={() => setMode("pay")}>{incoming ? "قبض" : "دفع"} الباقي <Money m={left} /></button>}
      <div className="pair"><button className="btn" onClick={() => window.print()}>اطبع</button><button className="btn" onClick={() => void copyText(text, toast)}>انسخ للواتساب</button></div>
      {owner && !doc.voided_at && <div className="pair">
        {RETURNS[doc.kind] && returnable && <button className="btn" onClick={() => setMode("return")}>مرتجع</button>}
        {!settlementOfWalkIn && doc.kind !== "freight" && <button className="btn give" onClick={() => setMode("void")}>إلغاء</button>}</div>}
      {owner && !doc.voided_at && doc.kind === "sale" && !doc.lines.some((l) => l.returned_packs) && <button className="btn" onClick={() => setMode("copy")}>فيها خطأ؟ ألغِ وانسخ للتصحيح</button>}
      {createPortal(<PrintPage doc={doc} />, document.getElementById("root")!)}
    </Sheet>
  );
}

function PrintPage({ doc }: { doc: Doc }) {
  const total = fromApi(doc.total), left = fromApi(doc.remaining);
  return (
    <div id="print">
      <header><div><img src="/logo.svg" alt="" /><h1>صهيب للزيوت</h1><p>{doc.kind_name} رقم {doc.number}{doc.voided_at ? " (ملغى)" : ""}</p></div><div><p>{doc.date}</p><p>{doc.party_name ?? "زبون عابر"}</p></div></header>
      {doc.lines.length > 0 && <table><thead><tr><th>الصنف</th><th>العبوة</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr></thead>
        <tbody>{doc.lines.map((l) => <tr key={l.id}><td><ProductName name={l.product_name} grade={l.product_grade} /></td><td>{l.pack_name}</td><td>{l.packs}</td><td>{plain(fromApi(l.unit_price))}</td><td>{plain(fromApi(l.total))}</td></tr>)}</tbody></table>}
      {fromApi(doc.discount) > 0 && <p>خصم: {plain(fromApi(doc.discount))} د.ل</p>}
      <p><b>المجموع: {plain(total)} د.ل</b></p>
      {doc.notes && doc.kind === "sale" && <p>{doc.notes}</p>}
      {doc.settlements?.map((x) => <p key={x.document}>{doc.status ? "" : "عن "}{invoiceText(x)}، {x.date}: {plain(fromApi(x.amount))} د.ل</p>)}
      {doc.status && !doc.voided_at && <p><b>{left > 0 ? `الباقي: ${plain(left)} د.ل` : "خالصة"}</b></p>}
    </div>
  );
}

function VoidSheet({ doc, copy, onClose, done }: { doc: Doc; copy?: boolean; onClose: () => void; done: () => void }) {
  const { send, busy, locked, error, setError } = useSubmit();
  const [reason, setReason] = useState("");
  return <Sheet title={`إلغاء ${doc.kind_name} ${doc.number}`} onClose={onClose} locked={busy || locked}>
    <p className="mute">ترجع البضاعة والمبالغ كما كانت، ويبقى الرقم في السجل مكتوباً عليه «ملغى».{copy && " ثم تُفتح نسخة منها في البيع لتصححها."}{doc.kind === "sale" && doc.party && " والإيصالات المسجلة بعدها تبقى رصيداً في حسابه."}</p>
    <Form error={error} busy={busy} locked={locked} button="ألغِ الآن" onSubmit={() => { if (!reason.trim()) return setError("اكتب سبب الإلغاء."); void send(`documents/${doc.id}/void/`, { reason }, done); }}>
      <Field label="السبب" value={reason} set={setReason} autoFocus /></Form></Sheet>;
}

/** The supplier's real price, typed wrong at the time. The difference goes to his account and the cost. */
function PriceFixSheet({ doc, line, onClose, done }: { doc: Doc; line: Doc["lines"][number]; onClose: () => void; done: (d: Doc) => void }) {
  const { send, busy, locked, error, setError } = useSubmit();
  const [price, setPrice] = useState("");
  const m = price.trim() === "" ? null : parseMoney(price) ?? (/^\s*[0٠]+\s*$/.test(price) ? 0 : null);
  const kept = line.packs - line.returned_packs;
  return <Sheet title={`تصحيح سعر في شراء ${doc.number}`} onClose={onClose} locked={busy || locked} dirty={!!price}>
    <p><Num v={line.packs} /> {line.pack_name} <ProductName name={line.product_name} grade={line.product_grade} />، سُجّلت بسعر <Money m={fromApi(line.unit_price)} /> للواحدة.</p>
    <Form error={error} busy={busy} locked={locked} button="صحّح السعر" onSubmit={() => { if (m === null) return setError("اكتب السعر الصحيح."); void send<Doc>("price-fixes/", { line: line.id, unit_price: toApi(m) }, done); }}>
      <Field label="السعر الصحيح للواحدة" value={price} set={setPrice} money className="big" placeholder="0" autoFocus />
      {m !== null && <p className="sm mute">يتغير حساب {doc.party_name} بـ<Money m={(m - fromApi(line.unit_price)) * kept} /> إن لم يُصحَّح قبل الآن، وتتعدل تكلفة البضاعة، وما بيع منها يدخل فرقه في الربح.</p>}
    </Form></Sheet>;
}

function ReturnSheet({ doc, onClose, done }: { doc: Doc; onClose: () => void; done: (d: Doc) => void }) {
  const { send, busy, locked, error, setError } = useSubmit();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [refund, setRefund] = useState("0");
  const [account, setAccount] = useState("cash");
  const sale = doc.kind === "sale";
  const lines = doc.lines.map((l) => ({ line: l, packs: parseCount(counts[l.id] || "0") }));
  // A discount on the invoice lowered each line; the return is worth what was really paid.
  const ratio = fromApi(doc.discount) ? fromApi(doc.total) / (fromApi(doc.total) + fromApi(doc.discount)) : 1;
  const value = lines.reduce((sum, { line, packs }) => sum + Math.round(fromApi(line.unit_price) * ratio) * (packs ?? 0), 0);
  function submit() {
    if (lines.some(({ line, packs }) => packs === null || packs > line.packs - line.returned_packs)) return setError("راجع العدد، لا يزيد على الباقي.");
    const chosen = lines.filter((l) => l.packs);
    if (!chosen.length) return setError("اكتب كم رجع من أي صنف.");
    const back = doc.party ? parseMoney(refund) : value;
    if (sale && (back === null || back > value)) return setError(`المردود لا يزيد على ${plain(value)}.`);
    void send<Doc>(RETURNS[doc.kind], {
      [sale ? "sale" : "source"]: doc.id, lines: chosen.map((l) => ({ line: l.line.id, packs: l.packs })),
      ...(sale ? { refund: toApi(back!), account } : {}),
    }, done);
  }
  return <Sheet title={`مرتجع من ${doc.kind_name} ${doc.number}`} onClose={onClose} locked={busy || locked}>
    <Form error={error} busy={busy} locked={locked} button="سجّل المرتجع" onSubmit={submit}>
      {doc.lines.filter((l) => l.returned_packs < l.packs).map((l) => <Field key={l.id} count value={counts[l.id] ?? ""} set={(v) => setCounts({ ...counts, [l.id]: v })} placeholder="0"
        label={<span><ProductName name={l.product_name} grade={l.product_grade} /> <span className="mute sm">الباقي <Num v={l.packs - l.returned_packs} /> {l.pack_name}</span></span>} />)}
      <div className="row"><span>قيمة المرتجع</span><b><Money m={value} /></b></div>
      {sale && doc.party && <Field label="كم أعدت له الآن؟ والباقي يُخصم من حسابه" value={refund} set={setRefund} money />}
      {sale && (!doc.party || !!parseMoney(refund)) && <Choice label="من أين أعدت المبلغ؟" value={account} set={setAccount} options={ACCOUNTS} />}
    </Form></Sheet>;
}
