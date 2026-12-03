import { expect, test } from "vitest";
import { fromApi, normalizeName, parseCount, parseMoney, plain, toApi } from "./money";

test("typed amounts", () => {
  expect(parseMoney("25.5")).toBe(25500);
  expect(parseMoney("٩٠٫٢٥٠")).toBe(90250);
  expect(parseMoney("1,200")).toBe(1200000);
  for (const bad of ["", "-5", "1.2345", "abc", "1e5"]) expect(parseMoney(bad)).toBeNull();
});
test("no float residue", () => {
  expect(fromApi("0.100") + fromApi("0.200")).toBe(300);
  expect(toApi(fromApi("1234567.891"))).toBe("1234567.891");
  expect(plain(1170000)).toBe("1,170");
});
test("counts are whole", () => {
  expect(parseCount("١٢")).toBe(12);
  expect(parseCount("1.5")).toBeNull();
});
test("names match however they are spelled", () => expect(normalizeName("أحمد  فتحى")).toBe(normalizeName("احمد فتحي")));
