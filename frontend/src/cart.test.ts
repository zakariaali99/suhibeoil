import { expect, test } from "vitest";
import type { Product } from "./api";
import { addToCart, cartLines, cartTotal, EMPTY, setTier, unitsInCart } from "./cart";

const oil: Product = { id: "a", name: "زيت", title: "زيت", brand: "", brand_id: null, grade_id: null, image: null, grade: "5W-30", unit: "عبوة", retail_price: "150.000", wholesale_price: "130.500", bulk_price: null, low_stock_at: 2, is_active: true, packs: [{ id: "k", name: "كرتونة", size: 6 }], stock: 20 };

test("unit and carton are separate lines counted together", () => {
  let cart = addToCart(addToCart(addToCart(EMPTY, "a", null, 1), "a", "k", 1), "a", null, 1);
  const lines = cartLines(cart, [oil]);
  expect(lines.length).toBe(2);
  expect(unitsInCart(lines, "a")).toBe(8);
  expect(cartTotal(lines)).toBe(8 * 150000);
  cart = addToCart(cart, "a", "k", -1);
  expect(cartLines(cart, [oil]).length).toBe(1);
});
test("changing tier drops agreed prices; a missing price is not zero", () => {
  const cart = { ...EMPTY, items: [{ product: "a", pack: null, packs: 2, price: 99000 }] };
  expect(cartTotal(cartLines(cart, [oil]))).toBe(198000);
  expect(cartTotal(cartLines(setTier(cart, "wholesale"), [oil]))).toBe(261000);
  expect(cartLines(setTier(cart, "bulk"), [oil])[0].price).toBeNull();
});
test("a pack removed meanwhile leaves the cart", () => {
  expect(cartLines(addToCart(EMPTY, "a", "gone", 1), [oil])).toEqual([]);
});
