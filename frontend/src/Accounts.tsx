import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Party, type Row } from "./api";
import { useApp, useSubmit } from "./app-context";
import { fromApi, normalizeName, parseMoney, toApi, today } from "./money";
import { useBackButton } from "./phone";
import { PartyForm } from "./PartyForm";
import { ReceiptSheet } from "./Receipt";
import { StatementSheet } from "./Statement";
import { Back, BigMoney, Choice, Field, Form, Money, Num, Search, Sheet, Status, WhenField } from "./ui";

const TALK: Record<string, string> = {
  sale: "أخذ بضاعة، فاتورة", sale_return: "أرجع بضاعة، مرتجع", purchase: "جاءت منه بضاعة، شراء", purchase_return: "رجّعنا له بضاعة، مرتجع",
  receipt: "قبضت منه، إيصال", payment: "دفعت له، إيصال", opening_balance: "رصيد قديم",
};

const OWED = ["sale", "purchase", "opening_balance"];

export function Accounts({ nav }: { nav: ReactNode }) {
  const { parties, owner, party: asked } = useApp();
  const [side, setSide] = useState<"us" | "them">(() => { const p = parties.find((x) => x.id === asked); return p && (fromApi(p.balance) < 0 || !p.is_customer) ? "them" : "us"; });
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string | null>(asked);
  const [open, setOpen] = useState(asked !== null);
  useBackButton(open, () => setOpen(false));
  const [adding, setAdding] = useState(false);
  const sign = side === "us" ? 1 : -1;
  const sum = (s: number) => parties.reduce((t, p) => t + Math.max(0, s * fromApi(p.balance)), 0);
  const shown = parties
    .filter((p) => (side === "us" ? p.is_customer || fromApi(p.balance) > 0 : p.is_supplier || fromApi(p.balance) < 0))
    .filter((p) => (p.is_active || fromApi(p.balance) !== 0 || q) && normalizeName(p.name + " " + (p.phone ?? "")).includes(normalizeName(q)))
    .sort((a, b) => sign * (fromApi(b.balance) - fromApi(a.balance)));
  const party = parties.find((p) => p.id === (picked ?? shown[0]?.id));
  const show = (id: string) => { setPicked(id); setOpen(true); };
  return (
    <div className={"app" + (party ? "" : " solo") + (open ? " open" : "")}>
      {nav}
      <main className="main"><div className="wrap">
        <div className="top"><h1>الديون والحسابات</h1><button className="chip on" onClick={() => setAdding(true)}>+ زبون أو مورد</button></div>
        {owner && <div className="sum">
          <button aria-pressed={side === "us"} onClick={() => { setSide("us"); setPicked(null); }}>لنا عند الناس<span className="good"><BigMoney m={sum(1)} /></span></button>
          <button aria-pressed={side === "them"} onClick={() => { setSide("them"); setPicked(null); }}>علينا للناس<span className="bad"><BigMoney m={sum(-1)} /></span></button></div>}
        <Search value={q} set={setQ} label="ابحث بالاسم أو الهاتف" />
        <div className="list">{shown.map((p) => {
          const b = fromApi(p.balance), v = sign * b;
          return <button key={p.id} className={"li" + (p.id === party?.id ? " on" : "")} onClick={() => show(p.id)}><span className="av">{p.name[0]}</span>
            <span className="g"><b>{p.name}</b><span className="mute sm">{p.is_active ? p.last_date ? <>آخر حركة <span className="n">{p.last_date}</span></> : "بلا حركة" : "موقوف"}</span></span>
            <span className="end">{v > 0 ? <span className={"amt " + (sign > 0 ? "good" : "bad")}><Money m={v} /></span> : v < 0 ? <span className="mute sm">{sign > 0 ? "له" : "عليه"} <Money m={-v} /></span> : <span className="mute">خالص</span>}</span></button>;
        })}{!shown.length && <p className="li mute">{q ? "لا يوجد أحد بهذا الاسم." : "لا توجد أسماء بعد. أضف أول اسم."}</p>}</div>
      </div></main>
      {party && <Account key={party.id} party={party} shown={open} back={() => setOpen(false)} />}
      {adding && <PartyForm supplier={side === "them"} onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); setSide(p.is_customer ? "us" : "them"); show(p.id); }} />}
    </div>
  );
}

function Account({ party, shown, back }: { party: Party; shown: boolean; back: () => void }) {
  const { owner, openDoc, version } = useApp();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<"" | "receipt" | "payment" | "edit" | "opening" | "statement">("");
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    api<Row[]>(`parties/${party.id}/statement/`).then((r) => { if (live) { setRows(r); setFailed(false); } }, () => live && setFailed(true));
    return () => { live = false; };
  }, [party.id, version]);
  // On a phone the panel is hidden until opened, and a hidden box has no height to scroll to.
  useEffect(() => { body.current?.scrollTo(0, body.current.scrollHeight); }, [rows, shown]);
  const b = fromApi(party.balance);
  const hasOpening = rows?.some((r) => r.kind === "opening_balance" && !r.voided);
  let day = "";
  return (
    <aside className="panel">
      <div className="phead"><Back onClick={back} /><span className="av">{party.name[0]}</span><div><h2>{party.name}</h2><span className="sm mute"><bdi dir="ltr">{party.phone}</bdi></span></div>
        {rows && rows.length > 0 && <button className="chip" onClick={() => setSheet("statement")}>كشف</button>}{owner && <button className="chip" onClick={() => setSheet("edit")}>تعديل</button>}</div>
      <div className="pbody chat" ref={body}>
        {failed && <p className="warn">لم نتمكن من جلب الحركات.</p>}
        {rows?.length === 0 && <div className="empty">لا توجد حركة بعد.{owner && <button className="chip" onClick={() => setSheet("opening")}>سجّل رصيداً قديماً</button>}</div>}
        {rows?.map((r, i) => {
          const amount = fromApi(r.amount), heading = r.date !== day && <span className="day n">{(day = r.date)}</span>;
          return <div key={i} style={{ display: "contents" }}>{heading}<button className={"bub " + (amount > 0 ? "out" : "inn") + (r.voided && !r.is_reversal ? " void" : "")} onClick={() => openDoc(r.source ?? r.document)}>
            <span>{r.is_reversal ? "إلغاء: " : ""}{TALK[r.kind] ?? r.kind} <Num v={r.number} /></span><Money m={Math.abs(amount)} />{!r.voided && OWED.includes(r.kind) && <Status status={fromApi(r.remaining) <= 0 ? "paid" : fromApi(r.remaining) < Math.abs(amount) ? "partial" : "unpaid"} left={fromApi(r.remaining)} />}{r.note && <span className="sm mute">{r.note}</span>}</button></div>;
        })}
      </div>
      <div className="pfoot">
        <div className="row"><span>{b > 0 ? "عليه لك" : b < 0 ? "عليك له" : "الحساب خالص"}</span><span className={"total " + (b > 0 ? "good" : b < 0 ? "bad" : "")}><Money m={Math.abs(b)} /></span></div>
        <div className={owner ? "pair" : ""}><button className="btn get" onClick={() => setSheet("receipt")}>قبضت منه</button>{owner && <button className="btn give" onClick={() => setSheet("payment")}>دفعت له</button>}</div>
        {owner && rows && rows.length > 0 && !hasOpening && <button className="link sm" onClick={() => setSheet("opening")}>سجّل رصيداً قديماً</button>}
      </div>
      {(sheet === "receipt" || sheet === "payment") && <ReceiptSheet kind={sheet} party={party} onClose={() => setSheet("")} />}
      {sheet === "statement" && rows && <StatementSheet party={party} rows={rows} onClose={() => setSheet("")} />}
      {sheet === "edit" && <PartyForm party={party} onClose={() => setSheet("")} onSaved={() => setSheet("")} onDeleted={back} />}
      {sheet === "opening" && <OpeningSheet party={party} onClose={() => setSheet("")} />}
    </aside>
  );
}

function OpeningSheet({ party, onClose }: { party: Party; onClose: () => void }) {
  const { toast } = useApp();
  const { send, busy, locked, error, setError } = useSubmit();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [who, setWho] = useState(party.is_customer ? "us" : "them");
  function submit() {
    const m = parseMoney(amount);
    if (!m) return setError("اكتب المبلغ.");
    void send("opening-balances/", { party: party.id, amount: (who === "us" ? "" : "-") + toApi(m), ...(date !== today() ? { date } : {}) }, () => { toast("سُجّل الرصيد القديم"); onClose(); });
  }
  return <Sheet title={`رصيد قديم مع ${party.name}`} onClose={onClose} locked={busy || locked}><Form error={error} busy={busy} locked={locked} button="سجّل" onSubmit={submit}>
    <Choice label="لمن المبلغ؟" value={who} set={setWho} options={[["us", "لنا عليه"], ["them", "له علينا"]]} /><Field label="المبلغ" value={amount} set={setAmount} money className="big" placeholder="0" autoFocus /><WhenField value={date} set={setDate} /></Form></Sheet>;
}
