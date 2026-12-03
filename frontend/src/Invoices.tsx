import { useEffect, useState, type ReactNode } from "react";
import { api, type ApiError, type Doc, type DocPage } from "./api";
import { useApp } from "./app-context";
import { fromApi } from "./money";
import { query, usePeriod } from "./Period";
import { ReceiptSheet } from "./Receipt";
import { ACCOUNTS, Choice, Icon, Money, Num, Search, Status } from "./ui";

const KINDS: [string, string][] = [["sale", "بيع"], ["purchase", "شراء"], ["receipt", "قبض"], ["payment", "دفع"]];
const STATUSES: [string, string][] = [["", "الكل"], ["open", "لم تكتمل"], ["unpaid", "غير مدفوعة"], ["partial", "جزئية"], ["paid", "خالصة"], ["voided", "ملغاة"]];

export function Invoices({ nav }: { nav: ReactNode }) {
  const { owner, version, openDoc } = useApp();
  const [kind, setKind] = useState("sale");
  const [status, setStatus] = useState("");
  const [account, setAccount] = useState("");
  const [q, setQ] = useState("");
  const [slowQ, setSlowQ] = useState("");
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState<"" | "receipt" | "payment">("");
  const [page, setPage] = useState<(DocPage & { loaded: number }) | null>(null);
  const [error, setError] = useState("");
  const { start, end, pick, label } = usePeriod("all");
  useEffect(() => { const t = setTimeout(() => setSlowQ(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const invoice = kind === "sale" || kind === "purchase";
  const path = (n: number) => "documents/" + query({ kind, status: invoice ? status : "", account, q: slowQ, start, end, page: String(n) });
  const first = path(1);
  useEffect(() => {
    let live = true;
    api<DocPage>(first).then((p) => { if (live) { setPage({ ...p, loaded: 1 }); setError(""); } }, (e: ApiError) => live && setError(e.message));
    return () => { live = false; };
  }, [first, version]);
  async function loadMore() {
    const from = first, next = page!.loaded + 1;
    try {
      const p = await api<DocPage>(path(next));
      setPage((old) => old && from === first ? { ...p, loaded: next, results: [...old.results, ...p.results.filter((d) => !old.results.some((o) => o.id === d.id))] } : old);
    } catch (e) { setError((e as ApiError).message); }
  }
  return (
    <div className="app solo">{nav}
      <main className="main"><div className="wrap narrow">
        <div className="top"><h1>الفواتير</h1><div className="acts"><button className="chip on" onClick={() => setSheet("receipt")}>إيصال قبض</button>{owner && <button className="chip" onClick={() => setSheet("payment")}>إيصال دفع</button>}</div></div>
        <div className="seg" role="group" aria-label="النوع">{KINDS.filter(([k]) => owner || k === "sale" || k === "receipt").map(([k, text]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{text}</button>)}</div>
        <div className="finder"><div className="inline"><Search value={q} set={setQ} label="اسم أو هاتف أو رقم" /><button className={"chip sq" + (start || end || account ? " on" : "")} aria-expanded={more} aria-label="تصفية بالتاريخ وطريقة الدفع" onClick={() => setMore(!more)}><Icon name="filter" /></button></div>
          {more && <div className="bal"><div className="pair">{pick}<Choice label="طريقة الدفع" value={account} set={setAccount} options={[["", "الكل"], ...ACCOUNTS]} /></div></div>}
          {invoice && <div className="chips" role="group" aria-label="السداد">{STATUSES.map(([k, text]) => <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(k)}>{text}</button>)}</div>}</div>
        {error && <p className="warn">{error}</p>}
        {page && <><p className="row sm mute"><span><Num v={page.count} /> {invoice ? "فاتورة" : "إيصال"}{(start || end) && `، ${label}`}</span>{invoice && status !== "voided" && <span>المجموع <Money m={fromApi(page.totals.total)} />، الباقي <b className={fromApi(page.totals.remaining) ? "bad" : "good"}><Money m={fromApi(page.totals.remaining)} /></b></span>}</p>
          <div className="list">{page.results.map((d) => <DocRow key={d.id} d={d} open={() => openDoc(d.id)} />)}{!page.results.length && <p className="li mute">لا شيء بهذا الاختيار.</p>}</div>
          {page.next && <button className="btn" onClick={() => void loadMore()}>اعرض أكثر</button>}</>}
      </div></main>
      {sheet && <ReceiptSheet kind={sheet} onClose={() => setSheet("")} />}
    </div>
  );
}

export function DocRow({ d, open }: { d: Doc; open: () => void }) {
  const total = fromApi(d.total), left = fromApi(d.remaining);
  return <button className="li" onClick={open}><span className="g"><b>{d.party_name ?? (d.kind === "sale" || (d.kind === "receipt" && d.source) ? "زبون عابر" : d.category || d.kind_name)}</b>
    <span className="sm mute">{d.kind_name} <Num v={d.number} />، <span className="n">{d.date}</span></span>
    {d.status === "partial" && <span className="prog" aria-hidden="true"><i style={{ width: `${100 * (1 - left / Math.abs(total))}%` }} /></span>}</span>
    <span className="end fix">{d.kind !== "adjustment" && <span className={"amt" + (d.voided_at ? " gone" : "")}><Money m={Math.abs(total)} /></span>}
      {d.status ? <Status status={d.status} left={left} /> : d.voided_at && <span className="badge voided">ملغى</span>}</span></button>;
}
