import type { Mills } from "./money";

export type Share = { id: string; remaining: Mills; amount: Mills };

/** The money fills the chosen invoices in order; anything over stays on the account. */
export function share(amount: Mills, chosen: { id: string; remaining: Mills }[]): { shares: Share[]; over: Mills } {
  let left = amount;
  const shares = chosen.map((invoice) => {
    const part = Math.min(left, invoice.remaining);
    left -= part;
    return { ...invoice, amount: part };
  }).filter((s) => s.amount > 0);
  return { shares, over: left };
}
