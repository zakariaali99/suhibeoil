import { expect, test } from "vitest";
import { rangeOf } from "./money";
import { share } from "./settle";

test("a receipt fills the chosen invoices in order", () => {
  const chosen = [{ id: "5", remaining: 500_000 }, { id: "2", remaining: 300_000 }];
  expect(share(500_000, chosen)).toEqual({ shares: [{ id: "5", remaining: 500_000, amount: 500_000 }], over: 0 });
  expect(share(600_000, chosen).shares.map((s) => s.amount)).toEqual([500_000, 100_000]);
  expect(share(900_000, chosen).over).toBe(100_000);
  expect(share(50_000, [])).toEqual({ shares: [], over: 50_000 });
});

test("periods end where they should", () => {
  expect(rangeOf("last", "2026-03-05")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
  expect(rangeOf("yesterday", "2026-01-01")).toEqual({ start: "2025-12-31", end: "2025-12-31" });
  expect(rangeOf("week", "2026-12-03").start).toBe("2026-11-27");
});
