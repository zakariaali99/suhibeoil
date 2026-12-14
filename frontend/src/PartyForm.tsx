import { useState } from "react";
import type { Party, Tier } from "./api";
import { TIERS, useApp, useSubmit } from "./app-context";
import { editable, latinDigits, parseMoney, toApi } from "./money";
import { DeleteButton } from "./Delete";
import { Choice, Field, Form, Sheet } from "./ui";

export function PartyForm({ party, customer, supplier, onClose, onSaved, onDeleted }: {
  party?: Party; customer?: boolean; supplier?: boolean; onClose: () => void; onSaved: (p: Party) => void; onDeleted?: () => void;
}) {
  const { owner } = useApp();
  const { send, busy, error, setError } = useSubmit();
  const [name, setName] = useState(party?.name ?? "");
  const [phone, setPhone] = useState(party?.phone ?? "");
  const [tier, setTier] = useState<Tier>(party?.tier ?? "retail");
  const [role, setRole] = useState(party ? (party.is_customer && party.is_supplier ? "both" : party.is_supplier ? "supplier" : "customer") : supplier ? "supplier" : "customer");
  const [limit, setLimit] = useState(editable(party?.credit_limit ?? null));
  const [notes, setNotes] = useState(party?.notes ?? "");
  const [active, setActive] = useState(party?.is_active === false ? "no" : "yes");
  function submit() {
    if (!name.trim()) return setError("اكتب الاسم.");
    const ceiling = limit.trim() ? parseMoney(limit) : null;
    if (limit.trim() && ceiling === null) return setError("سقف الدين رقم، أو اتركه فارغاً.");
    void send<Party>(party ? `parties/${party.id}/` : "parties/", {
      name, phone: latinDigits(phone).replace(/\s/g, ""), notes, is_customer: role !== "supplier",
      ...(owner ? { tier, is_supplier: role !== "customer", credit_limit: ceiling === null ? null : toApi(ceiling), is_active: active === "yes" } : {}),
    }, onSaved, party ? "PATCH" : "POST");
  }
  return (
    <Sheet title={party ? "تعديل الحساب" : "اسم جديد"} onClose={onClose} locked={busy}>
      <Form error={error} busy={busy} button={party ? "احفظ" : "أضف"} onSubmit={submit}>
        <Field label="الاسم" value={name} set={setName} autoFocus />
        <Field label="الهاتف (اختياري)" value={phone} set={setPhone} inputMode="tel" dir="ltr" placeholder="0912345678" />
        {owner && <>
          {!customer && <Choice label="من هو؟" value={role} set={setRole} options={[["customer", "زبون"], ["supplier", "مورد"], ["both", "زبون ومورد معاً"]]} />}
          {role !== "supplier" && <><Choice label="سعره" value={tier} set={(v) => setTier(v as Tier)} options={Object.entries(TIERS)} />
            <Field label="سقف الدين (اختياري)" value={limit} set={setLimit} money /></>}
          {party && <Choice label="الحساب" value={active} set={setActive} options={[["yes", "يعمل"], ["no", "موقوف"]]} />}
        </>}
        <Field label="ملاحظات" value={notes} set={setNotes} />
      </Form>
      {party && owner && <DeleteButton path={`parties/${party.id}/`} name={party.name} kind={party.is_customer ? "الزبون" : "المورد"} done={() => { onClose(); onDeleted?.(); }} />}
    </Sheet>
  );
}
