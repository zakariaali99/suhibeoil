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
  if (mode === "return") return <ReturnSheet doc={doc} onClose={() => setMode("")} done={(back) => { toast("سُجّل المرتجع"); openDoc(back.id); }} />;

  const party = parties.find((p) => p.id === doc.party);
  const total = fromApi(doc.total), left = fromApi(doc.remaining), owed = doc.status !== null, settlements = doc.settlements ?? [];
  const incoming = doc.kind === "sale" || (doc.kind === "opening_balance" && total > 0);
  const returnable = doc.lines.some((l) => l.returned_packs < l.packs);
  const settlementOfWalkIn = !!doc.source && !doc.party;
  const text = [`صهيب للزيوت`, `${doc.kind_name} ${doc.number}، ${doc.date}`, doc.party_name ?? "",
    ...doc.lines.map((l) => `${l.packs} ${l.pack_name} ${l.product_name} ${l.product_grade}: ${plain(fromApi(l.total))}`),
    `المجموع: ${plain(total)} د.ل`, ...settlements.map((x) => `${owed ? "" : "عن "}${invoiceText(x)}، ${x.date}: ${plain(fromApi(x.amount))}`),
    owed && !doc.voided_at ? `الباقي: ${plain(left)} د.ل` : ""].filter(Boolean).join("\n");
  const first = doc.lines[0] && products.find((p) => p.id === doc.lines[0].product);
  return (
    <Sheet title={<>{doc.kind_name} <Num v={doc.number} /></>} onClose={onClose}>
      {first && doc.kind === "sale" && !doc.voided_at && <div className="pour"><Can p={first} /></div>}
      {doc.voided_at && <p className="warn">ملغى: {doc.void_reason}</p>}
      <div className="slip">
        <div className="row"><b>{doc.party_name ?? (doc.kind === "sale" ? "زبون عابر" : doc.category)}</b><span className="mute n">{doc.date}</span></div>
        {doc.lines.map((l) => <div className="row" key={l.id}><span><Num v={l.packs} /> {l.pack_name} <ProductName name={l.product_name} grade={l.product_grade} />{l.returned_packs > 0 && <span className="bad sm"> رجع <Num v={l.returned_packs} /></span>}</span>{doc.kind !== "adjustment" && <Money m={fromApi(l.total)} />}</div>)}
        {doc.kind !== "adjustment" && <div className="row"><span>المجموع</span><b><Money m={total} /></b></div>}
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
      <p><b>المجموع: {plain(total)} د.ل</b></p>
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

function ReturnSheet({ doc, onClose, done }: { doc: Doc; onClose: () => void; done: (d: Doc) => void }) {
  const { send, busy, locked, error, setError } = useSubmit();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [refund, setRefund] = useState("0");
  const [account, setAccount] = useState("cash");
  const sale = doc.kind === "sale";
  const lines = doc.lines.map((l) => ({ line: l, packs: parseCount(counts[l.id] || "0") }));
  const value = lines.reduce((sum, { line, packs }) => sum + fromApi(line.unit_price) * (packs ?? 0), 0);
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
      {sale && <Choice label="من أين أعدت المبلغ؟" value={account} set={setAccount} options={ACCOUNTS} />}
    </Form></Sheet>;
}
