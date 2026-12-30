// @vitest-environment node
import { describe, expect, it } from "vitest";
import { outdatedReason, PLACEHOLDER_INPUTS, placeholderInputsOf, sampleAnswers } from "./placeholder-inputs";

const arizona = PLACEHOLDER_INPUTS[0]!;
/** Written out here too, so that a name taken from the entry fails a test. */
const rules = ["eligible_benefit_amount_before_recoupment_or_proration", "benefit_amount_after_allotment_test", "na_regular_month_allotment"];
const pkg = (...inputs: Array<{ name: string; default?: unknown }>) => ({ entities: [{ inputs: [{ name: "rent", default: 0 }] }, { inputs }] });

describe("placeholderInputsOf", () => {
  const has = pkg({ name: arizona.name, default: 292 });
  it("holds for its own package alone", () => {
    expect(placeholderInputsOf({ jurisdiction: "us-az", programId: "snap" }, has)).toEqual([arizona]);
    expect(placeholderInputsOf({ jurisdiction: "us-ny", programId: "snap" }, has)).toEqual([]);
    expect(placeholderInputsOf({ jurisdiction: "us-az", programId: "medicaid" }, has)).toEqual([]);
  });
  it("still holds when the package only moves the placeholder, and ends with the default or the input", () => {
    expect(placeholderInputsOf(arizona, pkg({ name: arizona.name, default: 298 }))).toEqual([arizona]);
    expect(placeholderInputsOf(arizona, pkg({ name: arizona.name }))).toEqual([]);
    expect(placeholderInputsOf(arizona, pkg())).toEqual([]);
    expect(placeholderInputsOf(arizona, null)).toEqual([]);
  });
  it("doesn't hold while the package withholds every result that uses the input, and holds again with the first one it gives", () => {
    const withholding = (outputs: readonly string[], status = "partial") => ({ ...has, status, withheld: [{ outputs: [...outputs, "net_income"], reason: "Waits." }] });
    expect(placeholderInputsOf(arizona, withholding(rules))).toEqual([]);
    for (const rule of rules) expect(placeholderInputsOf(arizona, withholding(rules.filter((name) => name !== rule)))).toEqual([arizona]);
    // With another status the list counts for nothing.
    expect(placeholderInputsOf(arizona, withholding(rules, "ready"))).toEqual([arizona]);
  });
});

describe("placeholderInputsOf with an answer", () => {
  const has = { ...pkg({ name: arizona.name, default: 292 }), status: "partial", withheld: [{ outputs: [...rules], reason: "Waits." }] };
  it.each(rules)("holds once the answer has %s, by its name or an address that ends in it, as a result or in the trace", (rule) => {
    for (const name of [rule, `us-az:made/up#${rule}`]) {
      for (const answer of [{ outputs: { [name]: 292 } }, { outputs: {}, trace: [{ variable: name, value: 292 }] }, { outputs: {}, trace: [{ variable: name, instances: [{ value: null }, { value: 292 }] }] }]) {
        expect(placeholderInputsOf(arizona, has, answer)).toEqual([arizona]);
        expect(placeholderInputsOf({ jurisdiction: "us-ny", programId: "snap" }, has, answer)).toEqual([]);
        expect(placeholderInputsOf(arizona, { ...has, entities: [] }, answer)).toEqual([]);
      }
      expect(placeholderInputsOf(arizona, has, { outputs: { [name]: null }, trace: [{ variable: name, value: null }] })).toEqual([]);
    }
  });
  it("doesn't hold for another result", () => {
    expect(placeholderInputsOf(arizona, has, { outputs: { gross_income: 900, [`${rules[0]}_note`]: 1 }, trace: [{ variable: "us-az:made/up#gross_income", value: 900 }] })).toEqual([]);
  });
});

describe("sampleAnswers", () => {
  it.each([
    ["a fact of the household", { household: { facts: { [arizona.name]: 768 } } }, true],
    ["an answer on an entity", { household: { facts: {}, entities: { Household: { "household:1": { [arizona.name]: 768 } } } } }, true],
    ["the placeholder filled in", { household: { entities: { Household: { "household:1": { [arizona.name]: 292 } } } } }, false],
    ["no number", { household: { facts: { [arizona.name]: true } } }, false],
    ["no mention", { household: { facts: { rent: 0 }, entities: { Household: { "household:1": {} } } } }, false],
    ["no household", {}, false],
    ["no sample", undefined, false],
  ])("reads %s", (_, request, answered) => {
    expect(sampleAnswers(request, arizona)).toBe(answered);
  });
});

describe("outdatedReason", () => {
  it("is null while the package starts the input at the placeholder", () => {
    expect(outdatedReason(arizona, pkg({ name: arizona.name, default: 292 }))).toBeNull();
  });
  it.each([
    ["no longer has the input", pkg()],
    ["no longer has the input", null],
    ["at 298, not 292", pkg({ name: arizona.name, default: 298 })],
    ["at nothing, not 292", pkg({ name: arizona.name })],
  ])("says when it %s", (reason, served) => {
    expect(outdatedReason(arizona, served)).toContain(reason);
  });
});

// Reads the public package, so that an entry can't outlive the repair. An
// outage or a refusal is not an answer about the package: skipped, not passed.
for (const entry of PLACEHOLDER_INPUTS) {
  const program = `${entry.jurisdiction}/${entry.programId}`;
  it(`finds the placeholder in the live ${program} package`, { timeout: 15_000 }, async (context) => {
    const response = await fetch(`https://axiom.org/api/axiom/runtime/packages/${program}`, { signal: AbortSignal.timeout(10_000) })
      .catch(() => null);
    const body = response && (response.ok || response.status === 404)
      ? ((await response.json().catch(() => null)) as { status?: string; data?: { package?: Parameters<typeof outdatedReason>[1] } } | null)
      : null;
    if (!body?.status) return context.skip("axiom.org gave no answer about the package");
    expect(outdatedReason(entry, body.data?.package)).toBeNull();
  });
}
