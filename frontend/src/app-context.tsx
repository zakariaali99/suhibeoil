import { createContext, useContext, useEffect, useRef, useState } from "react";
import { api, ApiError, newId, type Label, type Me, type Party, type Position, type Product, type Tier } from "./api";
import type { Cart } from "./cart";

export const TIERS: Record<Tier, string> = { retail: "تجزئة", wholesale: "جملة", bulk: "جملة الجملة" };

export type App = {
  me: Me; owner: boolean; products: Product[]; parties: Party[]; brands: Label[]; grades: Label[];
  reload: () => Promise<void>; toast: (text: string) => void; version: number;
  openDoc: (id: string) => void; go: (view: string) => void; openParty: (id: string, party?: Party) => void; party: string | null; editSale: (cart: Cart) => void;
};
export const AppContext = createContext<App>(null as unknown as App);
export const useApp = () => useContext(AppContext);

/** Money in each place and debts both ways, now. Only the owner may read it. */
export function usePosition() {
  const { owner, version } = useApp();
  const [position, setPosition] = useState<Position | null>(null);
  useEffect(() => {
    if (!owner) return;
    let live = true;
    api<Position>("reports/position/").then((p) => live && setPosition(p), () => undefined);
    return () => { live = false; };
  }, [owner, version]);
  return position;
}

/**
 * Sends an operation exactly once. If no answer came back, the same request with the same id is kept
 * and sent again unchanged, so a lost reply can never sell or pay twice.
 */
export function useSubmit() {
  const { reload } = useApp();
  const pending = useRef<{ path: string; method: string; body: object } | null>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");

  async function send<T>(path: string, body: object, done: (result: T) => void | Promise<void>, method = "POST") {
    if (running.current) return;
    running.current = true; setBusy(true); setError("");
    const wasLocked = pending.current !== null;
    pending.current ??= { path, method, body: { ...body, request_id: newId() } };
    let result: T;
    try {
      result = await api<T>(pending.current.path, pending.current.method, pending.current.body);
    } catch (e) {
      const failure = e as ApiError;
      // Once uncertain, only a real verdict on this same request may release it.
      const unresolved = failure.uncertain || (wasLocked && [401, 403, 429].includes(failure.status));
      setLocked(unresolved);
      if (unresolved) setError(failure.message + " لا نعرف هل سُجّلت. اضغط «أعد المحاولة»، ولن تتكرر.");
      else { pending.current = null; setError(failure.message); }
      running.current = false; setBusy(false);
      return;
    }
    pending.current = null; running.current = false; setLocked(false); setBusy(false);
    await done(result);
    await reload().catch(() => undefined);
  }
  return { send, busy, locked, error, setError };
}
