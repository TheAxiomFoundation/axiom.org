// @vitest-environment node
import { describe, expect, it } from "vitest";
import corpusSubtrees from "@/lib/axiom/corpus-subtrees.json";
import { PAUSED_FILES, pausedFileAmong, pausedTargets } from "./paused-files";

const catalog = corpusSubtrees.modules.map(({ target }) => target);

describe("PAUSED_FILES", () => {
  it.each(PAUSED_FILES)("names a file of the saved catalog, once: $root", ({ root }) => {
    expect(catalog.filter((target) => target === root)).toHaveLength(1);
    expect(PAUSED_FILES.filter((entry) => entry.root === root)).toHaveLength(1);
  });
  it.each(PAUSED_FILES)("gives one sentence without numbers, and a public issue: $root", ({ reason, issue }) => {
    expect(reason).toMatch(/^[A-Z][^.\d]+\.$/);
    expect(issue).toMatch(/^https:\/\/github\.com\/TheAxiomFoundation\/rulespec-[a-z-]+\/issues\/\d+$/);
  });
});

describe("pausedFileAmong", () => {
  it("finds the listed files, and no other file of the catalog", () => {
    expect(catalog.filter((target) => pausedFileAmong([target])).sort()).toEqual(PAUSED_FILES.map(({ root }) => root).sort());
  });
  it.each(PAUSED_FILES)("finds $root by one of its rules, and among other files", (entry) => {
    expect(pausedFileAmong([`${entry.root}#some_rule`])).toBe(entry);
    expect(pausedFileAmong(["be:statutes/income_tax/rates", entry.root])).toBe(entry);
  });
  it.each(PAUSED_FILES)("leaves a file alone whose name only starts like $root", ({ root }) => {
    expect(pausedFileAmong([`${root}_2`, `${root}/1`, root.slice(0, -1), `x${root}`])).toBeUndefined();
  });
  it("finds nothing among no files", () => {
    expect(pausedFileAmong([])).toBeUndefined();
  });
});

describe("the list", () => {
  it("holds these files with these issues", () => {
    expect(Object.fromEntries(PAUSED_FILES.map(({ root, issue }) => [root, Number(issue!.split("/").pop())]))).toEqual({
      "be:regulations/social_security/self_employed/contributions": 170,
      "be:regulations/health_insurance/incapacity/indemnity_rates": 173,
      "be:statutes/disability/allowances": 174,
      "be-bru:statutes/disability/elderly_care_allowance": 190,
      "be:statutes/family_benefits/regional_routing": 163,
      "be-vlg:statutes/family_benefits/amounts": 163,
      "be-bru:statutes/family_benefits/basic_amounts": 163,
      "be-bru:statutes/family_benefits/social_supplements": 163,
      "be-wal:statutes/family_benefits/amounts": 163,
      "be-dg:statutes/family_benefits/amounts": 163,
      "be:statutes/social_integration/minimum_income_amounts": 185,
      "be:regulations/social_integration/earned_income_disregards": 185,
      "be:regulations/social_integration/resource_calculation": 203,
      "be:statutes/income_guarantee_for_elderly/resources": 183,
      "be:regulations/pensions/workers/retirement_and_survivor": 178,
      "be:statutes/income_tax/individual/joint_assessment": 180,
      "be:statutes/income_tax/individual/tax_reductions_and_credits": 157,
      "be:regulations/career_break/parental_leave/allowance_amounts": 191,
      "be:regulations/social_security/workers/remuneration_base": 196,
      "be:statutes/social_security/workers/contribution_rates": 206,
    });
  });
});

describe("pausedTargets", () => {
  const listed = PAUSED_FILES.map(({ root }) => root);
  it.each(PAUSED_FILES)("adds a file that takes $root in, and a file that takes that one in", ({ root }) => {
    // The outer file comes first, so one pass over the files isn't enough.
    const paused = pausedTargets([
      { target: "be:outer", imports: ["be:inner"] },
      { target: "be:inner", imports: ["be:other", root] },
      { target: "be:other", imports: [] },
      { target: "be:plain" },
    ]);
    expect([...paused].sort()).toEqual([...listed, "be:inner", "be:outer"].sort());
  });
  it("adds these files of the saved catalog", () => {
    const added = [...pausedTargets(corpusSubtrees.modules)].filter((target) => !listed.includes(target));
    expect(added.sort()).toEqual([
      "be-bru:statutes/family_benefits/eligibility",
      "be-bru:statutes/family_benefits/selected_amount",
      "be-dg:statutes/family_benefits/eligibility",
      "be-vlg:statutes/family_benefits/eligibility",
      "be-wal:statutes/family_benefits/eligibility",
      "be:statutes/income_guarantee_for_elderly/payable_amount",
      "be:statutes/social_integration/payable_amount",
    ]);
  });
});
