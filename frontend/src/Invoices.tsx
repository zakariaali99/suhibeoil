import { useEffect, useState, type ReactNode } from "react";
import { api, type ApiError, type Doc, type DocPage } from "./api";
import { useApp } from "./app-context";
import { fromApi } from "./money";
import { query, usePeriod } from "./Period";
import { ReceiptSheet } from "./Receipt";
import { ReceiveSheet } from "./Stock";
import { ACCOUNTS, Choice, Icon, Money, Num, Search, Status } from "./ui";

type Side = "sales" | "purchases";
const KINDS: Record<Side, [string, string][]> = {
  sales: [["sale", "فواتير البيع"], ["receipt", "إيصالات القبض"]],
  purchases: [["purchase", "فواتير الشراء"], ["payment", "دفعات للموردين"]],
};
const STATUSES: [string, string][] = [["", "الكل"], ["open", "لم تكتمل"], ["unpaid", "غير مدفوعة"], ["partial", "جزئية"], ["paid", "خالصة"], ["voided", "المحذوفة"]];

export const Invoices = ({ nav }: { nav: ReactNode }) => <DocList nav={nav} side="sales" />;
export const Purchases = ({ nav }: { nav: ReactNode }) => <DocList nav={nav} side="purchases" />;

/** Sales and purchases are kept apart, each with its own receipts, as in the old system. */
function DocList({ nav, side }: { nav: ReactNode; side: Side }) {
  const { owner, version, openDoc, go } = useApp();
  const [kind, setKind] = useState(KINDS[side][0][0]);
  const [status, setStatus] = useState("");
  const [account, setAccount] = useState("");
  const [q, setQ] = useState("");
  const [slowQ, setSlowQ] = useState("");
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState<"" | "receipt" | "payment" | "receive">("");
  const [page, setPage] = useState<(DocPage & { loaded: number }) | null>(null);
  const [error, setError] = useState("");
  const { start, end, pick, label, key: period, reset } = usePeriod("all");
  useEffect(() => { const t = setTimeout(() => setSlowQ(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const invoice = kind === "sale" || kind === "purchase";
  const statusName = (invoice || status === "voided") && status ? STATUSES.find(([k]) => k === status)?.[1] : "";
  const active = (period !== "all" ? 1 : 0) + (statusName ? 1 : 0) + (account ? 1 : 0);
  const filters = (n?: number) => query({ kind, status: invoice || status === "voided" ? status : "", account, q: slowQ, start, end, ...(n ? { page: String(n) } : {}) });
  const first = "documents/" + filters(1);
  useEffect(() => {
    let live = true;
    api<DocPage>(first).then((p) => { if (live) { setPage({ ...p, loaded: 1 }); setError(""); } }, (e: ApiError) => live && setError(e.message));
    return () => { live = false; };
  }, [first, version]);
  async function loadMore() {
    const from = first, next = page!.loaded + 1;
    try {
      const p = await api<DocPage>("documents/" + filters(next));
      setPage((old) => old && from === first ? { ...p, loaded: next, results: [...old.results, ...p.results.filter((d) => !old.results.some((o) => o.id === d.id))] } : old);
    } catch (e) { setError((e as ApiError).message); }
  }
  return (
    <div className="app solo">{nav}
      <main className="main"><div className="wrap narrow">
        <div className="top"><h1>{side === "sales" ? "الفواتير" : "المشتريات"}</h1><div className="acts">
          {side === "sales" ? <button className="chip on" onClick={() => setSheet("receipt")}>إيصال قبض</button>
            : <><button className="chip on" onClick={() => setSheet("receive")}>وصلت بضاعة</button><button className="chip" onClick={() => setSheet("payment")}>إيصال دفع</button><button className="chip" onClick={() => go("stock")}>المنتجات</button></>}
          {owner && <a className="chip filepick" href={"/api/documents/export/" + filters()} download>Excel</a>}</div></div>
        <div className="seg" role="group" aria-label="النوع">{KINDS[side].filter(([k]) => owner || k === "sale" || k === "receipt").map(([k, text]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{text}</button>)}</div>
        <div className="finder"><div className="inline"><Search value={q} set={setQ} label={side === "sales" ? "اسم أو هاتف أو رقم أو صنف" : "مورد أو رقم فاتورته أو صنف"} /><button className={"chip sq has-count" + (active ? " on" : "")} aria-expanded={more} aria-label="تصفية" onClick={() => setMore(!more)}><Icon name="filter" />{active > 0 && <i className="count">{active}</i>}</button></div>
          {more && <div className="filters">
            <h3>الفترة</h3>{pick}
            {<><h3>{invoice ? "السداد" : "الحالة"}</h3><div className="chips" role="group" aria-label="السداد">{(invoice ? STATUSES : STATUSES.filter(([k]) => k === "" || k === "voided")).map(([k, text]) => <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{text}</button>)}</div></>}
            <Choice label="طريقة الدفع" value={account} set={setAccount} options={[["", "الكل"], ...ACCOUNTS]} />
            <div className="inline">{active > 0 && <button className="btn ghost" onClick={() => { reset(); setStatus(""); setAccount(""); }}>امسح الكل</button>}<button className="btn gold" onClick={() => setMore(false)}>تم</button></div>
          </div>}</div>
        {error && <p className="warn">{error}</p>}
        {page && <><p className="row sm mute"><span><Num v={page.count} /> {invoice ? "فاتورة" : "إيصال"}{(start || end) && `، ${label}`}{statusName && `، ${statusName}`}{account && `، ${ACCOUNTS.find(([k]) => k === account)?.[1]}`}</span>{invoice && status !== "voided" && <span>المجموع <Money m={fromApi(page.totals.total)} />، الباقي <b className={fromApi(page.totals.remaining) ? "bad" : "good"}><Money m={fromApi(page.totals.remaining)} /></b></span>}</p>
          <div className="list">{page.results.map((d) => <DocRow key={d.id} d={d} open={() => openDoc(d.id)} />)}{!page.results.length && <p className="li mute">لا شيء بهذا الاختيار.</p>}</div>
          {page.next && <button className="btn" onClick={() => void loadMore()}>اعرض أكثر</button>}</>}
      </div></main>
      {(sheet === "receipt" || sheet === "payment") && <ReceiptSheet kind={sheet} onClose={() => setSheet("")} />}
      {sheet === "receive" && <ReceiveSheet onClose={() => setSheet("")} />}
    </div>
  );
}

export function DocRow({ d, open }: { d: Doc; open: () => void }) {
  const total = fromApi(d.total), left = fromApi(d.remaining);
  return <button className="li" onClick={open}><span className="g"><b>{d.party_name ?? (d.kind === "sale" || (d.kind === "receipt" && d.source) ? "زبون عابر" : d.category || d.kind_name)}</b>
    <span className="sm mute">{d.kind_name} <Num v={d.number} />، <span className="n">{d.date}</span></span>
    {d.status === "partial" && <span className="prog" aria-hidden="true"><i style={{ width: `${100 * (1 - left / Math.abs(total))}%` }} /></span>}</span>
    <span className="end fix">{d.kind !== "adjustment" && <span className={"amt" + (d.voided_at ? " gone" : "")}><Money m={Math.abs(total)} /></span>}
      {d.status ? <Status status={d.status} left={left} /> : d.voided_at && <span className="badge voided">محذوفة</span>}</span></button>;
}
