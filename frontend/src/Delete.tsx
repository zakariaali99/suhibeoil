import { useState } from "react";
import { useApp, useSubmit } from "./app-context";
import { Sheet } from "./ui";

/** Deleting hides a record from every list. Its old invoices keep its name, so the books stay right. */
export function DeleteButton({ path, name, kind, done }: { path: string; name: string; kind: string; done: () => void }) {
  const { toast } = useApp();
  const { send, busy, error } = useSubmit();
  const [asking, setAsking] = useState(false);
  return <>
    <button type="button" className="btn del" onClick={() => setAsking(true)}>احذف {kind}</button>
    {asking && <Sheet title={`تحذف «${name}»؟`} onClose={() => setAsking(false)} locked={busy}>
      <p>يختفي من كل القوائم ولا يرجع. الفواتير القديمة التي فيها تبقى كما هي، فلا يتغير شيء في الحسابات.</p>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="pair"><button className="btn" disabled={busy} onClick={() => setAsking(false)}>لا، ارجع</button>
        <button className="btn give" disabled={busy} onClick={() => void send(path, {}, () => { setAsking(false); toast("حُذف"); done(); }, "DELETE")}>نعم، احذف</button></div>
    </Sheet>}
  </>;
}
