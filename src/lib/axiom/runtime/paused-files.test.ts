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
  it.each(PAUSED_FILES)("gives one or two sentences without numbers, and a public issue if there is one: $root", ({ reason, issue }) => {
    expect(reason).toMatch(/^[A-Z][^.\d]+\.( [A-Z][^.\d]+\.)?$/);
    if (issue !== undefined) expect(issue).toMatch(/^https:\/\/github\.com\/TheAxiomFoundation\/rulespec-[a-z-]+\/issues\/\d+$/);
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
    expect(Object.fromEntries(PAUSED_FILES.map(({ root, issue }) => [root, issue ? Number(issue.split("/").pop()) : null]))).toEqual({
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
      "us-ak:policies/dpa/atap/standards/2026/adult-included-maximum-payment": null,
      "us-ak:regulations/aac/title-7/chapter-45/45-400-child-support-income": null,
      "us-ak:regulations/aac/title-7/chapter-45/45-485-care-disregard": null,
      "us-ak:regulations/aac/title-7/chapter-45/45-525-payment-amount": null,
      "us-al:policies/dhr/public-assistance-payment-manual/appendix-n/section-2/payment-computation": null,
      "us-ca:policies/cdss/calworks/monthly-aid-payment": null,
      "us-co:regulations/9-ccr-2503-6/3.606.2": null,
      "us-de:regulations/title-16/4000-financial-responsibility/4007-standards-of-need-and-payment-standard": null,
      "us-fl:policies/dcf/ess-program-policy-manual/2600-calculation-of-benefits/page-21": null,
      "us-fl:policies/dcf/ess-program-policy-manual/appendix-a-5-temporary-cash-assistance-income-standards/page-1": null,
      "us-ga:policies/dfcs/tanf/1605/block-14": null,
      "us-ks:policies/dcf/keesm/keesm7400/cash-proration-rounding": null,
      "us-ny:policies/otda/tanf-state-plan-2024-2026/financial-eligibility-and-income-disregards": null,
      "us-ny:policies/otda/tanf-state-plan-2024-2026/standard-of-need-and-monthly-grant": null,
      "us-tx:policies/hhs/texas-works-handbook/a-1340-income-limits/block-16": null,
      "us:statutes/26/164/f": null,
    });
  });
  it.each([
    ["us-ak:policies/dpa/atap/standards/2026/adult-included-maximum-payment", "Alaska", "Your State's cash assistance office"],
    ["us-ak:regulations/aac/title-7/chapter-45/45-400-child-support-income", "Alaska", "Your State's cash assistance office"],
    ["us-ak:regulations/aac/title-7/chapter-45/45-485-care-disregard", "Alaska", "Your State's cash assistance office"],
    ["us-ak:regulations/aac/title-7/chapter-45/45-525-payment-amount", "Alaska", "Your State's cash assistance office"],
    ["us-al:policies/dhr/public-assistance-payment-manual/appendix-n/section-2/payment-computation", "Alabama", "Your State's cash assistance office"],
    ["us-ca:policies/cdss/calworks/monthly-aid-payment", "California", "Your county's CalWORKs office"],
    ["us-co:regulations/9-ccr-2503-6/3.606.2", "Colorado", "Your county human services department"],
    ["us-de:regulations/title-16/4000-financial-responsibility/4007-standards-of-need-and-payment-standard", "Delaware", "Your State's cash assistance office"],
    ["us-fl:policies/dcf/ess-program-policy-manual/2600-calculation-of-benefits/page-21", "Florida", "Your State's cash assistance office"],
    ["us-fl:policies/dcf/ess-program-policy-manual/appendix-a-5-temporary-cash-assistance-income-standards/page-1", "Florida", "Your State's cash assistance office"],
    ["us-ga:policies/dfcs/tanf/1605/block-14", "Georgia", "Your State's cash assistance office"],
    ["us-ks:policies/dcf/keesm/keesm7400/cash-proration-rounding", "Kansas", "Your State's cash assistance office"],
    ["us-ny:policies/otda/tanf-state-plan-2024-2026/financial-eligibility-and-income-disregards", "New York", "Your local social services district"],
    ["us-ny:policies/otda/tanf-state-plan-2024-2026/standard-of-need-and-monthly-grant", "New York", "Your local social services district"],
    ["us-tx:policies/hhs/texas-works-handbook/a-1340-income-limits/block-16", "Texas", "Your State's cash assistance office"],
  ])("says of %s that cash assistance for %s can't be calculated yet, and who can tell", (root, state, office) => {
    expect(pausedFileAmong([root])!.reason).toBe(
      `Axiom can't calculate cash assistance for ${state} yet: its rules for it aren't complete. ${office} can tell you whether you qualify and for how much.`,
    );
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
      "us-de:regulations/title-16/4000-financial-responsibility/4008-financial-eligibility-and-grant-computation",
    ]);
  });
});
