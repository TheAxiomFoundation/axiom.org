import { expect, it } from "vitest";
import { isCalculationRuleId, isRuleId, parseModuleId } from "./rule-id";

it.each([
  ["us:statutes/26/32", "us", "statutes/26/32"],
  ["uk-isle-of-wight:policies/ctr/2026", "uk-isle-of-wight", "policies/ctr/2026"],
  ["uk-ab2:policies/ctr", "uk-ab2", "policies/ctr"],
  ["us-nj:statutes/54a:4-7", "us-nj", "statutes/54a:4-7"],
  ["us:a–b/1396u–1", "us", "a–b/1396u–1"],
])("reads %s", (id, jurisdiction, path) => {
  expect(parseModuleId(id)).toEqual({ jurisdiction, path });
  expect(isRuleId(`${id}#input.x-1`)).toBe(true);
  expect(isRuleId(id)).toBe(false);
});

it.each([
  "US:statutes/1", "usa:statutes/1", "uk-:a", "uk-w:a", "uk--wight:a", "uk-Wight:a",
  "us:uk:statutes/1", "us:/a", "us:a//b", "us:a/", "us:a/../b", "us:./b", "us:a/..", "us:a b", "us:a\n",
])("refuses %j", id => {
  expect(parseModuleId(id)).toBeNull();
  expect(isRuleId(`${id}#r`)).toBe(false);
});

it("takes only text with one rule name", () => {
  for (const id of [undefined, 7, ["us:a#r"], "us:a#", "us:a#r#s", "us:a#r s"]) expect(isRuleId(id)).toBe(false);
});

it("knows the ids a calculation takes", () => {
  expect(isCalculationRuleId("us-co:regulations/10-ccr/4.2#r")).toBe(true);
  for (const id of ["uk-isle-of-wight:a#r", "uk-wight:a#r", "uk-of-ab:a#r", "us-la:statutes/47:297#r", "us:a#input.x"]) expect(isCalculationRuleId(id)).toBe(false);
});
