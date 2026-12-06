export type Tier = "retail" | "wholesale" | "bulk";
export type Pack = { id: string; name: string; size: number; retail_price: string | null; wholesale_price: string | null; bulk_price: string | null };
export type Product = {
  id: string; name: string; title: string; brand: string; brand_id: string | null; grade: string; grade_id: string | null;
  image: string | null; unit: string; retail_price: string | null;
  wholesale_price: string | null; bulk_price: string | null; low_stock_at: number; notes?: string;
  is_active: boolean; packs: Pack[]; stock: number; stock_value?: string;
};
export type Label = { id: string; name: string; is_active: boolean };
export type Party = {
  id: string; name: string; phone: string | null; is_customer: boolean; is_supplier: boolean; tier: Tier;
  credit_limit: string | null; notes: string; is_active: boolean; balance: string; last_date: string | null;
};
export type Line = {
  id: string; product: string; product_name: string; product_grade: string; pack_name: string;
  pack_size: number; packs: number; quantity: number; unit_price: string; total: string; returned_packs: number;
};
export type Doc = {
  id: string; kind: string; kind_name: string; number: number; date: string; party: string | null;
  party_name: string | null; source: string | null; total: string; discount: string; paid: string; category: string;
  notes: string; created_by: string; created_at: string; voided_at: string | null; void_reason: string; lines: Line[];
  freight: string; remaining: string; status: "paid" | "partial" | "unpaid" | "voided" | null; account: string | null; counted: string | null;
  settlements?: { document: string; kind: string; kind_name: string; number: number; date: string; amount: string; created_by: string }[];
};
export type DocPage = { count: number; next: string | null; results: Doc[]; totals: { total: string; remaining: string } };
export type Move = {
  document: string; kind: string; kind_name: string; number: number; date: string; party: string | null;
  quantity: number; packs: number; pack_name: string; unit_price: string; value: string; left: number;
};
export type Position = { owed_to_us: string; we_owe: string; stock_value: string; cash: Record<string, string> };
export type OpenDoc = { id: string; kind: string; kind_name: string; number: number; date: string; total: string; remaining: string };
export type Row = {
  document: string; kind: string; number: number; date: string; amount: string; is_reversal: boolean;
  source: string | null; voided: boolean; note: string; remaining: string; balance: string;
};
export type Me = { id: string; username: string; role: "owner" | "seller"; csrf: string };
export type User = { id: string; username: string; role: "owner" | "seller"; is_active: boolean };

/** status 0: no answer arrived, so the server may or may not have done it. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
  get uncertain() { return this.status === 0 || this.status >= 500; }
}

let csrf = "";
export const setCsrf = (token: string) => { csrf = token; };

function firstMessage(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data && typeof data === "object")
    for (const value of Object.values(data)) { const found = firstMessage(value); if (found) return found; }
  return null;
}

/** A FormData body (a picture) is sent as it is; anything else as JSON. */
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch("/api/" + path, {
      method, credentials: "same-origin",
      headers: { ...(form ? {} : { "Content-Type": "application/json" }), ...(method === "GET" ? {} : { "X-CSRFToken": csrf }) },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
  } catch { throw new ApiError("لم يصل رد من الخادم. تأكد من الإنترنت.", 0); }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 403 && path !== "me/") window.dispatchEvent(new Event("check-session"));
    throw new ApiError(
      response.status >= 500 ? "حدث خطأ في الخادم." : firstMessage(data) ?? "لم تنجح العملية.", response.status);
  }
  if (data === null) throw new ApiError("رد الخادم غير مفهوم.", 0);
  return data as T;
}

/** crypto.randomUUID needs https; the shop may open the app over plain http on its own network. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}
