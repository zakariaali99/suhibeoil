import { useEffect, useState } from "react";
import { api, type ApiError, type Doc, type OpenDoc, type Party } from "./api";
import { useApp, usePosition, useSubmit } from "./app-context";
import { fromApi, normalizeName, parseMoney, plain, toApi, today, type Mills } from "./money";
import { share } from "./settle";
import { ACCOUNTS, Choice, Field, Form, Money, Num, Search, Sheet, WhenField, shortOf, useCheck } from "./ui";

type Kind = "receipt" | "payment";

/** قبض من زبون or دفع لمورد: pick who, pick which invoices, write the amount. */
export function ReceiptSheet({ kind, party: given, invoice, onClose }: { kind: Kind; party?: Party; invoice?: string; onClose: () => void }) {
  const { parties } = useApp();
  const [picked, setPicked] = useState<string | null>(given?.id ?? null);
  const party = parties.find((p) => p.id === picked);
  if (!party) return <PickParty key="who" kind={kind} onClose={onClose} choose={setPicked} />;
  return <Amount key={party.id} kind={kind} party={party} invoice={invoice} onClose={onClose} back={given ? undefined : () => setPicked(null)} />;
}

function PickParty({ kind, choose, onClose }: { kind: Kind; choose: (id: string) => void; onClose: () => void }) {
  const { parties } = useApp();
  const [q, setQ] = useState("");
  const sign = kind === "receipt" ? 1 : -1;
  const due = (p: Party) => sign * fromApi(p.balance);
  const shown = parties.filter((p) => p.is_active && (kind === "receipt" ? p.is_customer : p.is_supplier) || due(p) > 0)
    .filter((p) => p.is_active && normalizeName(p.name + " " + (p.phone ?? "")).includes(normalizeName(q)))
    .sort((a, b) => due(b) - due(a));
  return <Sheet title={kind === "receipt" ? "إيصال قبض: من من؟" : "إيصال دفع: لمن؟"} onClose={onClose}>
    <Search value={q} set={setQ} label="ابحث بالاسم أو الهاتف" />
    <div className="list">{shown.map((p) => <button key={p.id} className="li" onClick={() => choose(p.id)}><span className="av">{p.name[0]}</span><span className="g"><b>{p.name}</b></span>
      {due(p) > 0 ? <span className="amt"><Money m={due(p)} /></span> : <span className="mute sm">خالص</span>}</button>)}
      {!shown.length && <p className="li mute">لا يوجد أحد بهذا الاسم.</p>}</div></Sheet>;
}

function Amount({ kind, party, invoice, onClose, back }: { kind: Kind; party: Party; invoice?: string; onClose: () => void; back?: () => void }) {
  const { owner, toast, openDoc } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [open, setOpen] = useState<{ id: string; doc: OpenDoc; remaining: Mills }[] | null>(null);
  const [failed, setFailed] = useState("");
  const [chosen, setChosen] = useState<string[]>(invoice ? [invoice] : []);
  const [typed, setTyped] = useState<string | null>(null);
  const [account, setAccount] = useState("cash");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState(today());
  const sign = kind === "receipt" ? 1 : -1;
  useEffect(() => {
    let live = true;
    api<OpenDoc[]>(`parties/${party.id}/open/`).then((rows) => live && setOpen(
      rows.map((doc) => ({ id: doc.id, doc, remaining: sign * fromApi(doc.remaining) })).filter((r) => r.remaining > 0)),
      (e: ApiError) => live && setFailed(e.message));
    return () => { live = false; };
  }, [party.id, sign]);
  const picks = chosen.flatMap((id) => open?.filter((r) => r.id === id) ?? []);
  const sum = picks.reduce((t, r) => t + r.remaining, 0);
  const text = typed ?? (sum ? String(sum / 1000) : "");
  const amount = parseMoney(text) ?? 0;
  const { shares, over } = share(amount, picks);
  const position = usePosition();
  const due = sign * fromApi(party.balance);
  // Far more than he owes is most often an extra zero; a little more is an advance and needs no question.
  const owes = due > 0 ? `${kind === "receipt" ? "عليه" : "له علينا"} ${plain(due)} د.ل فقط` : "حسابه خالص";
  const check = useCheck(amount > Math.max(due, 0) * 1.5 + 1000
    ? `${party.name} ${owes}، والزائد ${plain(amount - Math.max(due, 0))} د.ل يبقى ${kind === "receipt" ? "له" : "لنا عنده"} رصيداً. متأكد من المبلغ؟`
    : kind === "payment" ? shortOf(position, account, amount) : "");
  function toggle(id: string) { setChosen((old) => old.includes(id) ? old.filter((x) => x !== id) : [...old, id]); setTyped(null); }
  function submit() {
    if (!amount) return setError("اكتب المبلغ، مثلاً 100");
    if (!check.ok()) return setError("");
    void send<Doc>(kind + "s/", {
      party: party.id, amount: toApi(amount), account, notes, ...(owner && date !== today() ? { date } : {}),
      invoices: shares.map((s) => ({ document: s.id, amount: toApi(s.amount) })),
    }, (doc) => { toast(kind === "receipt" ? "سُجّل القبض" : "سُجّل الدفع"); onClose(); openDoc(doc.id); });
  }
  return <Sheet title={`${kind === "receipt" ? "قبض من" : "دفع إلى"} ${party.name}`} onClose={onClose} locked={busy || locked} dirty={typed !== null || !!notes}>
    {back && !locked && <button type="button" className="link" onClick={back}>غيّر الاسم</button>}
    {failed && <p className="warn">{failed}</p>}
    <Form error={error} busy={busy || (!open && !failed)} locked={locked} warning={check.shown} button={amount ? <>{kind === "receipt" ? "اقبض" : "ادفع"} <Money m={amount} /></> : "سجّل"} onSubmit={submit}>
      <Field label="المبلغ" value={text} set={setTyped} money className="big" placeholder="0" autoFocus />
      {!chosen.length && due > 0 && <button type="button" className="chip" onClick={() => setTyped(String(due / 1000))}>الحساب كله <Money m={due} /></button>}
      {!!open?.length && <div className="picks" role="group" aria-label="الفواتير المفتوحة"><b>عن أي فاتورة؟</b>
        <button type="button" className="opt" aria-pressed={!chosen.length} onClick={() => { setChosen([]); setTyped(null); }}><i /><span><b>وزّع على الأقدم</b><span className="sm mute">النظام يكمّل الأقدم فالأقدم</span></span></button>
        {open.map(({ id, doc, remaining }) => {
          const s = shares.find((x) => x.id === id);
          return <button type="button" key={id} className="opt" aria-pressed={chosen.includes(id)} onClick={() => toggle(id)}><i />
            <span><b>{NAMES[doc.kind] ?? doc.kind_name} <Num v={doc.number} /></b><span className="sm mute n">{doc.date}</span>
              {s && <span className={"sm " + (s.amount === s.remaining ? "good" : "bad")}>{s.amount === s.remaining ? "تصير خالصة" : <>يبقى <Money m={s.remaining - s.amount} /></>}</span>}</span>
            <span className="end fix"><b><Money m={remaining} /></b>{remaining !== Math.abs(fromApi(doc.total)) && <span className="sm mute">من <Money m={Math.abs(fromApi(doc.total))} /></span>}</span></button>;
        })}</div>}
      {open?.length === 0 && <p className="mute">{kind === "receipt" ? "لا فواتير مفتوحة عليه. المبلغ يُحفظ له رصيداً." : "لا فواتير مفتوحة له. المبلغ يُحفظ لنا عنده."}</p>}
      {picks.length > 0 && over > 0 && <p className="sm mute">الزائد <Money m={over} /> {open!.length > picks.length ? "يذهب لأقدم فاتورة أخرى." : "يبقى رصيداً في الحساب."}</p>}
      <Choice label="كيف؟" value={account} set={setAccount} options={ACCOUNTS} />
      <WhenField value={date} set={setDate} />
      <Field label="ملاحظة (اختياري)" value={notes} set={setNotes} /></Form></Sheet>;
}

const NAMES: Record<string, string> = { sale: "فاتورة", purchase: "شراء", opening_balance: "رصيد قديم", payment: "دفعة", receipt: "قبض", purchase_return: "مرتجع شراء", sale_return: "مرتجع" };
export const invoiceText = (d: { kind: string; kind_name: string; number: number }) => `${NAMES[d.kind] ?? d.kind_name} ${d.number}`;
export const amountText = (m: Mills) => `${plain(m)} د.ل`;
