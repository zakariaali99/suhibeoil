import { useState } from "react";
import { createPortal } from "react-dom";
import type { Party, Row } from "./api";
import { useApp } from "./app-context";
import { fromApi, plain, shiftDays, today } from "./money";
import { Field, Money, Sheet, copyText } from "./ui";

const NAMES: Record<string, string> = { sale: "فاتورة بيع", sale_return: "مرتجع بيع", purchase: "شراء", purchase_return: "مرتجع شراء", receipt: "قبض", payment: "دفع", opening_balance: "رصيد قديم" };
const side = (m: number) => (m > 0 ? "عليه" : m < 0 ? "له" : "خالص");

/** What the customer sees: cancelled papers and their reversals are left out, they sum to nothing. */
export function StatementSheet({ party, rows, onClose }: { party: Party; rows: Row[]; onClose: () => void }) {
  const { toast } = useApp();
  const valid = rows.filter((r) => !r.voided).sort((a, b) => a.date.localeCompare(b.date));
  const [start, setStart] = useState(shiftDays(today(), -90));
  const before = valid.filter((r) => start && r.date < start).reduce((t, r) => t + fromApi(r.amount), 0);
  let balance = before;
  const list = valid.filter((r) => !start || r.date >= start).map((r) => ({ ...r, m: fromApi(r.amount), after: (balance += fromApi(r.amount)) }));
  const name = (r: Row) => `${NAMES[r.kind] ?? r.kind} ${r.number}`;
  const text = ["صهيب للزيوت", `كشف حساب ${party.name}، ${today()}`, ...(before ? [`رصيد سابق: ${side(before)} ${plain(Math.abs(before))}`] : []),
    ...list.map((r) => `${r.date} ${name(r)}: ${r.m > 0 ? "+" : "-"}${plain(Math.abs(r.m))}`), `الحساب: ${side(balance)} ${balance ? plain(Math.abs(balance)) + " د.ل" : ""}`].join("\n");
  return <Sheet title={`كشف حساب ${party.name}`} onClose={onClose}>
    <Field label="من تاريخ (اتركه فارغاً للكل)" type="date" value={start} set={setStart} max={today()} />
    <div className="slip">{before !== 0 && <div className="row"><span>رصيد سابق</span><b>{side(before)} <Money m={Math.abs(before)} /></b></div>}
      {list.map((r, i) => <div className="row" key={i}><span>{name(r)} <span className="sm mute n">{r.date}</span></span><span className={r.m > 0 ? "" : "good"}><Money m={Math.abs(r.m)} /></span></div>)}
      {!list.length && <p className="mute">لا حركة في هذه المدة.</p>}
      <div className="row"><b>الحساب</b><b>{side(balance)} {balance !== 0 && <Money m={Math.abs(balance)} />}</b></div></div>
    <div className="pair"><button className="btn" onClick={() => window.print()}>اطبع</button><button className="btn" onClick={() => void copyText(text, toast)}>انسخ للواتساب</button></div>
    {createPortal(<div id="print"><header><div><img src="/logo.svg" alt="" /><h1>صهيب للزيوت</h1><p>كشف حساب</p></div><div><p>{today()}</p><p>{party.name}</p></div></header>
      <table><thead><tr><th>التاريخ</th><th>البيان</th><th>عليه</th><th>له</th><th>الرصيد</th></tr></thead><tbody>
        {before !== 0 && <tr><td /><td>رصيد سابق</td><td /><td /><td>{side(before)} {plain(Math.abs(before))}</td></tr>}
        {list.map((r, i) => <tr key={i}><td>{r.date}</td><td>{name(r)}</td><td>{r.m > 0 ? plain(r.m) : ""}</td><td>{r.m < 0 ? plain(-r.m) : ""}</td><td>{side(r.after)} {r.after ? plain(Math.abs(r.after)) : ""}</td></tr>)}</tbody></table>
      <p><b>الحساب: {side(balance)} {balance ? `${plain(Math.abs(balance))} د.ل` : ""}</b></p></div>, document.getElementById("root")!)}
  </Sheet>;
}
