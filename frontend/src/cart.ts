import type { Doc, Pack, Party, Product, Tier } from "./api";
import { fromApi, type Mills } from "./money";

export type Item = { product: string; pack: string | null; packs: number; price?: Mills };
export type Cart = { items: Item[]; party: string | null; tier: Tier; date?: string; paid?: Mills; discount?: Mills; notes?: string };
export type CartLine = { item: Item; product: Product; pack: Pack | null; size: number; price: Mills | null; total: Mills };
export const EMPTY: Cart = { items: [], party: null, tier: "retail" };

export const unitPrice = (product: Product, tier: Tier): Mills | null => {
  const price = product[`${tier}_price`];
  return price ? fromApi(price) : null;
};

/** A carton's own price, or its size times the unit price. */
export function packPrice(product: Product, pack: Pack | null, tier: Tier): Mills | null {
  const own = pack?.[`${tier}_price`];
  if (own) return fromApi(own);
  const unit = unitPrice(product, tier);
  return unit === null ? null : unit * (pack?.size ?? 1);
}

/** What one smallest unit cost on average; null when there is none in stock or it is hidden. */
export const unitCost = (product: Product): Mills | null =>
  product.stock > 0 && product.stock_value !== undefined ? Math.round(fromApi(product.stock_value) / product.stock) : null;

export function cartLines(cart: Cart, products: Product[]): CartLine[] {
  return cart.items.flatMap((item) => {
    const product = products.find((p) => p.id === item.product);
    const pack = item.pack ? product?.packs.find((p) => p.id === item.pack) : null;
    if (!product || pack === undefined) return []; // removed since it was added
    const size = pack?.size ?? 1;
    const price = item.price ?? packPrice(product, pack, cart.tier);
    return [{ item, product, pack, size, price, total: (price ?? 0) * item.packs }];
  });
}

export const cartTotal = (lines: CartLine[]): Mills => lines.reduce((sum, line) => sum + line.total, 0);
export const unitsInCart = (lines: CartLine[], product: string): number =>
  lines.filter((l) => l.product.id === product).reduce((sum, l) => sum + l.size * l.item.packs, 0);

export function addToCart(cart: Cart, product: string, pack: string | null, by: number): Cart {
  const same = (i: Item) => i.product === product && i.pack === pack;
  const items = cart.items.some(same)
    ? cart.items.map((i) => (same(i) ? { ...i, packs: i.packs + by } : i))
    : [...cart.items, { product, pack, packs: by }];
  return { ...cart, items: items.filter((i) => i.packs > 0) };
}

export const setPacks = (cart: Cart, item: Item, packs: number): Cart => ({
  ...cart, items: cart.items.map((i) => (i.product === item.product && i.pack === item.pack ? { ...i, packs } : i)),
});

/** A price agreed under one tier does not survive a change of tier. */
export const setTier = (cart: Cart, tier: Tier): Cart => ({
  ...cart, tier, items: cart.items.map(({ price: _agreed, ...item }) => item),
});
/** Choosing who buys sets his usual prices, but a price already agreed for this invoice stays. */
export const setParty = (cart: Cart, party: Party | null): Cart =>
  ({ ...cart, tier: party?.tier ?? "retail", party: party?.id ?? null });

/** A cancelled sale back in the cart, at the prices it was sold for, ready to be corrected. */
export function cartFromSale(doc: Doc, products: Product[], party: Party | null): { cart: Cart; missing: number } {
  const tier = party?.tier ?? "retail";
  const items = doc.lines.flatMap((line): Item[] => {
    const product = products.find((p) => p.id === line.product);
    const pack = line.pack_size > 1 ? product?.packs.find((k) => k.name === line.pack_name && k.size === line.pack_size) : null;
    if (!product || pack === undefined) return [];
    const usual = packPrice(product, pack, tier), price = fromApi(line.unit_price);
    const agreed = usual === price ? {} : { price };
    return [{ product: product.id, pack: pack?.id ?? null, packs: line.packs, ...agreed }];
  });
  const discount = fromApi(doc.discount);
  return { cart: { items, party: party?.id ?? null, tier, date: doc.date, paid: fromApi(doc.paid), ...(discount ? { discount } : {}), ...(doc.notes ? { notes: doc.notes } : {}) }, missing: doc.lines.length - items.length };
}
