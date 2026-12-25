import { describe, it, expect } from "vitest";
import {
  axiomAppUrl,
  axiomAppUrlForCitation,
  humanizeCitation,
  humanizeRuleName,
  humanizeSource,
  isReadableLawFile,
  isReadableLawSource,
  readableLawTarget,
  readableSourceFileLegalId,
} from "./citations";

describe("a citation path that holds a colon", () => {
  it("keeps the whole section number in the link and the citation", () => {
    expect(axiomAppUrl("us-la:statutes/47:297/4")).toBe("/us-la/statute/47:297/4");
    expect(humanizeCitation("us-la:statutes/47:297/4")).toBe("Louisiana Code § 47:297.4");
  });
});

describe("axiomAppUrlForCitation", () => {
  it("appends the cited subsection as path segments", () => {
    expect(
      axiomAppUrlForCitation("us-ga:statutes/48/48-7A-3", "48-7A-3(c)"),
    ).toBe("/us-ga/statute/48/48-7A-3/c");
    expect(
      axiomAppUrlForCitation(
        "us:regulations/7-cfr/273/10",
        "7 CFR 273.10(e)(2)(ii)(A)",
      ),
    ).toBe("/us/regulation/7/273/10/e/2/ii/A");
  });

  it("links the file home when the citation names no subsection", () => {
    // The file id already carries the subsection — no doubling.
    expect(
      axiomAppUrlForCitation("us:statutes/7/2017/a", "7 USC 2017(a)"),
    ).toBe("/us/statute/7/2017/a");
    expect(
      axiomAppUrlForCitation("us-ia:statutes/422/12C", "Iowa Code section 422.12C"),
    ).toBe("/us-ia/statute/422/12C");
    expect(axiomAppUrlForCitation("us-ia:statutes/422/12C", null)).toBe(
      "/us-ia/statute/422/12C",
    );
  });

  it("drops the humanized jurisdiction suffix from citation tails", () => {
    // meta.citation for state rules is humanized with a proper-noun
    // suffix — "(Colorado)" must never become a URL segment.
    expect(
      axiomAppUrlForCitation(
        "us-co:regulations/10-ccr-2506-1/4.207.3",
        "10 CCR 2506-1 § 4.207.3 (Colorado)"
      )
    ).toBe("/us-co/regulation/10-ccr-2506-1/4.207.3");
    expect(
      axiomAppUrlForCitation(
        "us-co:regulations/10-ccr-2506-1/4.207",
        "10 CCR 2506-1 § 4.207(a) (Colorado)"
      )
    ).toBe("/us-co/regulation/10-ccr-2506-1/4.207/a");
  });

  it("ignores URL-hostile or interior parentheticals", () => {
    expect(
      axiomAppUrlForCitation("us:statutes/26/21", "26 USC 21 (as amended) text"),
    ).toBe("/us/statute/26/21");
    expect(
      axiomAppUrlForCitation("us:statutes/26/21", "26 USC 21(e/../../etc)"),
    ).toBe("/us/statute/26/21");
  });
});

describe("state and policy citations", () => {
  it("never cites state statutes as USC", () => {
    expect(humanizeCitation("us-ia:statutes/422/12C")).toBe(
      "Iowa Code § 422.12C",
    );
    expect(humanizeCitation("us-ia:statutes/422/12C/3")).toBe(
      "Iowa Code § 422.12C(3)",
    );
    expect(humanizeCitation("us-ga:statutes/48/48-7A-3")).toBe(
      "Georgia Code § 48-7A-3",
    );
    expect(humanizeCitation("us-mt:statutes/15-30-2318")).toBe(
      "Montana Code § 15-30-2318",
    );
    expect(humanizeCitation("us-ny:statutes/nyc/11-1701")).toBe(
      "NYC § 11-1701 (New York)",
    );
  });

  it("keeps the federal USC form", () => {
    expect(humanizeCitation("us:statutes/26/21")).toBe("26 USC § 21");
    expect(humanizeCitation("us:statutes/7/2017/a")).toBe("7 USC § 2017(a)");
  });

  it("humanizes policy documents instead of dumping raw paths", () => {
    expect(
      humanizeCitation(
        "us-ak:policies/dpa/apa/standards/2026/state-supplement-payment-standard",
      ),
    ).toBe("Alaska · DPA · State Supplement Payment Standard");
    expect(
      humanizeCitation(
        "us-ca:policies/dor/spotlight-on-social-security/2026-01/block-7",
      ),
    ).toBe("California · DOR · Spotlight On Social Security");
    expect(
      humanizeCitation("us:policies/usda/snap/fy-2026-cola/maximum-allotments"),
    ).toBe("Federal · USDA · Maximum Allotments");
  });
});

describe("manual-bucket citations", () => {
  const moBlock =
    "us-mo:manual/dss/snap/1115-000-00/1115-035-00/1115-035-25/block-1";

  it("links a manual home to its deepest real section (block leaves drop)", () => {
    expect(axiomAppUrl(moBlock)).toBe(
      "/us-mo/manual/dss/snap/1115-000-00/1115-035-00/1115-035-25",
    );
  });

  it("humanizes a manual citation", () => {
    expect(humanizeCitation(moBlock)).toBe("MO DSS SNAP Manual 1115.035.25");
  });

  it("recognizes slash-form manual sources", () => {
    expect(
      humanizeSource("us-mo/manual/dss/snap/1115-000-00/1115-035-00/1115-035-25"),
    ).toBe("MO DSS SNAP Manual 1115.035.25");
  });

  it("leaves statute and regulation links untouched", () => {
    expect(axiomAppUrl("us:regulations/7-cfr/273/10")).toBe(
      "/us/regulation/7/273/10",
    );
    expect(axiomAppUrl("us:statutes/7/2017/a")).toBe("/us/statute/7/2017/a");
  });
});

describe("humanizeRuleName", () => {
  it("title-cases snake_case rule names", () => {
    expect(humanizeRuleName("elderly_disabled_credit")).toBe(
      "Elderly Disabled Credit",
    );
    expect(humanizeRuleName("snap_monthly_allotment")).toBe(
      "SNAP Monthly Allotment",
    );
    expect(humanizeRuleName("taxable_year_is_full_12_months")).toBe(
      "Taxable Year Is Full 12 Months",
    );
  });

  it("keeps acronyms upper-case", () => {
    expect(humanizeRuleName("cdcc")).toBe("CDCC");
    expect(humanizeRuleName("snap_agi_limit")).toBe("SNAP AGI Limit");
    expect(humanizeRuleName("eitc_child_count")).toBe("EITC Child Count");
    expect(humanizeRuleName("ssn_verification_required")).toBe(
      "SSN Verification Required",
    );
    expect(humanizeRuleName("itin_user")).toBe("ITIN User");
    expect(humanizeRuleName("amt_exemption_base_amount")).toBe(
      "AMT Exemption Base Amount",
    );
    expect(humanizeRuleName("earnings_with_fica_withheld")).toBe(
      "Earnings With FICA Withheld",
    );
    expect(humanizeRuleName("person_described_in_42_cfr_435_4")).toBe(
      "Person Described In 42 CFR 435 4",
    );
    expect(humanizeRuleName("lcwra_element_amount")).toBe(
      "LCWRA Element Amount",
    );
    // Tokens the shared DISPLAY_ACRONYMS registry folded in from the other
    // humanizers' retired sets now render here too.
    expect(humanizeRuleName("us_citizen_status")).toBe("US Citizen Status");
    expect(humanizeRuleName("aca_premium_credit")).toBe("ACA Premium Credit");
    expect(humanizeRuleName("snap_standard_deduction_48_states_dc")).toBe(
      "SNAP Standard Deduction 48 States DC",
    );
    expect(
      humanizeRuleName(
        "household_received_leap_or_e_ebt_payment_within_previous_12_months",
      ),
    ).toBe("Household Received LEAP Or E EBT Payment Within Previous 12 Months");
    expect(humanizeRuleName("snap_state_sme_flat_amount")).toBe(
      "SNAP State SME Flat Amount",
    );
    expect(
      humanizeRuleName("actual_excess_applies_when_excess_exceeds_smed"),
    ).toBe("Actual Excess Applies When Excess Exceeds SMED");
    expect(humanizeRuleName("ak_ssp_payment_standard")).toBe(
      "Ak SSP Payment Standard",
    );
  });

  it("upper-cases the SNAP immigration acronyms", () => {
    // Rule names from the signed SNAP immigration encoding
    // (corpus-subtrees.json carries the first two).
    expect(humanizeRuleName("lpr_subject_to_five_year_waiting_period")).toBe(
      "LPR Subject To Five Year Waiting Period",
    );
    expect(humanizeRuleName("snap_eligible_non_citizen_under_obbb")).toBe(
      "SNAP Eligible Non Citizen Under OBBB",
    );
    expect(humanizeRuleName("cofa_citizen_lawfully_residing")).toBe(
      "COFA Citizen Lawfully Residing",
    );
    expect(humanizeRuleName("prwora_qualified_alien")).toBe("PRWORA Qualified Alien");
    expect(humanizeRuleName("ina_section_212_status")).toBe("INA Section 212 Status");
    expect(humanizeRuleName("qc_error_case")).toBe("QC Error Case");
    // Whole-word only: words that merely contain the tokens stay words.
    expect(humanizeRuleName("final_income_quota")).toBe("Final Income Quota");
  });

  it("does not touch words that merely contain acronym substrings", () => {
    expect(humanizeRuleName("debtor_has_ssn")).toBe("Debtor Has SSN");
    expect(humanizeRuleName("countable_debt_amount")).toBe(
      "Countable Debt Amount",
    );
  });

  it("is stable when re-humanizing output", () => {
    const label = humanizeRuleName("eitc_child_count");
    expect(humanizeRuleName(label)).toBe(label);
  });

  it("leaves already-humanized plain words unchanged", () => {
    expect(humanizeRuleName("Taxable Year")).toBe("Taxable Year");
  });

  it("survives odd input", () => {
    expect(humanizeRuleName("")).toBe("");
    expect(humanizeRuleName("__x__")).toBe("X");
  });
});

describe("readable-law gate (#191)", () => {
  it("admits every bucket the reader can render", () => {
    for (const file of [
      "us:statutes/26/32",
      "us-co:regulations/10-ccr-2506-1/4.110",
      "us-nc:policies/dhhs/fns/appendix-3300-glossary/page-12",
      "us:guidance/ssa/cola/2026",
      "us:bills/hr-1234",
      "us-fl:manual/dcf/ess-program-policy-manual",
    ]) {
      expect(isReadableLawFile(file)).toBe(true);
    }
  });

  it("rejects non-law buckets and admits sources by the same set", () => {
    expect(isReadableLawFile("us:packages/snap/composed")).toBe(false);
    expect(isReadableLawSource("us:statutes/7/2014#a")).toBe(true);
    expect(isReadableLawSource("us-ak:policies/dpa/apa/standards/2026")).toBe(
      true
    );
    expect(isReadableLawSource("2026 APA Payment Standards, A1E")).toBe(false);
  });
});

describe("the subsection a citation adds to the file's address", () => {
  const NJ = "us-nj:statutes/54a:4-7";
  const LA = "us-la:statutes/47:297/4";
  const CFR = "us:regulations/7-cfr/273/10";
  const link = (file: string, citation: string) =>
    axiomAppUrlForCitation(file, citation)!.slice(axiomAppUrl(file)!.length);

  it.each([
    ["us:statutes/26/152", "26 USC 152(c)(1)(E)", "/c/1/E"],
    ["us:statutes/26/21", "26 U.S.C. § 21 (a) ( 2 ) as amended", "/a/2"],
    ["us:statutes/26/21", "26 USC 21(a1)(viii)(aaa)", "/a1/viii/aaa"],
    ["us:statutes/26/21", "26 USC 21(e-1)(1-F)", "/e-1/1-F"],
    ["us:statutes/26/21", "Title 26, section 21(b).", "/b"],
    ["us:statutes/26/21", "us:statutes/26/21(b)", "/b"],
    ["us:statutes/42/1396u–1", "42 USC 1396u-1(a)", "/a"],
    [CFR, "7 CFR § 273.10(e)(2)(ii)(A)", "/e/2/ii/A"],
    ["us-ca:statutes/wic/11450", "Welfare and Institutions Code § 11450(a)(1)", "/a/1"],
    ["us-co:regulations/10-ccr-2506-1/4.207", "10 CCR 2506-1 § 4.207(a) (Colorado)", "/a"],
    ["us-ny:statutes/tax/606", "TAX § 606(d) (New York)", "/d"],
    ["us-ak:regulations/aac/title-7/chapter-45/45-280-resource-limit", "7 AAC 45.280(b)", "/b"],
    ["us-tn:regulations/1240-01/04/16/block-1", "1240 01 § 04.16(block-1)(b)", "/b"],
    ["us-ia:statutes/422/12C", "422.12C(3)", "/3"],
    ["uk:regulations/uksi/2013/376/36", "reg. 36(1)(za)", "/1/za"],
    ["be:statutes/family_benefits/amounts", "be/statute/family_benefits/amounts(2)", "/2"],
    ["us:regulations/42-cfr/435/120/ssi-group", "42 CFR § 435.120(ssi-group)(b)", "/b"],
    ["us:regulations/42-cfr/435/120/ssi-group", "us/regulation/42-cfr/435/120/ssi-group(b)", "/b"],
    // A section number that holds a colon, however it is spelled.
    [NJ, "54a:4-7(a)", "/a"],
    [NJ, "N.J.S.A. 54A:4-7(a)(2)", "/a/2"],
    ["us-nj:statutes/54a/4-7", "54a:4-7(a)", "/a"],
    [LA, "47:297.4(A)", "/A"],
    [LA, "us-la/statute/47:297/4(A)", "/A"],
    ["us-la:statutes/47:297.4", "us-la/statute/47:297/4(A)", "/A"],
    ["us-co:statutes/39/39-22-104", "39-22-104(1.7)(a)", "/1.7/a"],
    // What the address already has is not doubled.
    ["us:statutes/42/415/b", "42 USC 415(b)(b)(2)", "/b/2"],
    ["us-ny:regulations/18-nycrr/387/14/a/5", "18 NYCRR 387.14(a)(5)", ""],
    ["us-ny:regulations/18-nycrr/387/14/a/5", "us-ny/regulation/18-nycrr/387/14/a/5(i)", "/i"],
    ["us-co:statutes/39/39-22-104/3/a", "39-22-104(3)(a)(I)", "/I"],
    [`${NJ}/a`, "54A:4-7(a)(2)", "/2"],
  ])("%s cited as %s adds %j", (file, citation, added) => {
    expect(link(file, citation)).toBe(added);
  });

  it.each([
    // Two sections, or two subsections.
    [NJ, "54a:4-7(a), 54a:4-8(b)"],
    [NJ, "54A:4-7 and 54A:4-8(b)"],
    [LA, "47:32.4(B), 47:297.4(A)"],
    ["us-la:statutes/47:297.4", "us-la/statute/47:297/4(A), us-la/statute/47:32/4(B)"],
    [`${NJ}/a`, "54A:4-7(b), 54A:4-7(a)(2)"],
    ["us:statutes/26/152", "26 USC 152(c)(1)(E), 6013"],
    ["us:statutes/26/21", "26 USC 21(a)(2)(A), 21(g)(3)"],
    ["us:statutes/26/21", "26 USC 121(a), 21(b)"],
    ["us:statutes/26/21", "26 USC 26, 21(b)"],
    ["us:statutes/26/21", "sections 26 and 21(b)"],
    ["us:statutes/26/21", "26 USC 21(e)(3)-(4)"],
    ["us:statutes/26/21", "26, 21(b)"],
    ["us:statutes/26/21", "26 & 21(b)"],
    ["us:statutes/26/21", "26 USC 21(b) or c"],
    ["us:statutes/26/21", "26 USC 21(b) et seq."],
    ["us:statutes/26/21", "26 USC 21(a-c)"],
    ["us:statutes/26/21", "26 USC 21(a)(1-3)"],
    ["us:statutes/26/21", "26 USC 21(a)(1)(ii-iv)"],
    ["us:statutes/26/21", "26 USC 21(a)(1)(i)-iv"],
    // Another section, code or place.
    ["us:statutes/26/21", "26 USC 121(a)"],
    ["us:statutes/26/21", "Tax year 2021; 26 USC 21(c)"],
    ["us:statutes/26/21", "21 USC 21(a)"],
    ["us:statutes/26/21", "section 21(c) of the Social Security Act"],
    ["us:statutes/26/21", "section 21(c), under the Social Security Act"],
    ["us:statutes/26/21", "26 CFR 21(a)"],
    [CFR, "7 USC 273.10(e)"],
    ["us:statutes/26/21", "us/regulation/26/21(a)"],
    [CFR, "us/statute/7/273/10(e)"],
    ["us-ny:regulations/18-nycrr/387/12/f/3/iii", "us-ny/regulation/18-nycrr/387/12/f/3/vii(B)"],
    [LA, "us-tx/statute/47:297/4(A)"],
    ["us:statutes/7/2014", "Section X(e)(6)"],
    [CFR, "10(e)"],
    [LA, "4(A)"],
    [LA, "47:297(4)(a)"],
    // A subsection that doesn't fit the address, or may repeat its end.
    [`${NJ}/a`, "54A:4-7(b)(2)"],
    ["us:statutes/26/223/b", "us/statute/26/223/b(b)(2)"],
    // No subsection at all.
    ["us:statutes/26/21", "26 USC 21"],
    ["us:statutes/26/21", "26 USC 21 (as amended) text"],
    ["us:statutes/26/21", "26 USC 21(2024)"],
    ["us:statutes/26/21", "26 USC 21(e/../../etc)"],
    ["us:statutes/26/21", "26 USC 21(a"],
    ["us-co:regulations/10-ccr-2506-1/4.207.3", "10 CCR 2506-1 § 4.207.3 (Colorado)"],
  ])("%s cited as %s stays the file's own address", (file, citation) => {
    expect(link(file, citation)).toBe("");
  });

  it("reads no citation too long to name one section", () => {
    for (const text of ["1", " ", "(", "()", "a.", "(a) "]) {
      const start = performance.now();
      expect(link(NJ, text.repeat(100_000) + "54a:4-7(a)")).toBe("");
      expect(performance.now() - start).toBeLessThan(500);
    }
  });
});

describe("readableLawTarget (#190 question nodes)", () => {
  const consumers = [
    {
      legalId: "us:statutes/26/21#treated_as_not_married_under_section_21",
      source: "26 USC 21(e)(3)-(4)",
    },
  ];

  it("rules read their own home with their own citation", () => {
    expect(
      readableLawTarget({
        legalId: "us:statutes/26/21#cdcc_dollar_limit",
        ruleSource: "26 USC 21(c)",
        citation: "26 USC 21(c)",
        isQuestion: false,
        consumers,
      })
    ).toEqual({
      fileLegalId: "us:statutes/26/21",
      citation: "26 USC 21(c)",
      ruleName: "cdcc_dollar_limit",
    });
  });

  it("a question housed IN a law file still borrows its consumer (the age case)", () => {
    expect(
      readableLawTarget({
        legalId: "us:statutes/26/22#age",
        ruleSource: null,
        citation: "26 USC § 22",
        isQuestion: true,
        consumers: [
          {
            legalId: "us:statutes/26/22#section_22_aged_individual",
            source: "26 USC 22(b)(1)",
          },
        ],
      })
    ).toEqual({
      fileLegalId: "us:statutes/26/22",
      citation: "26 USC 22(b)(1)",
      ruleName: "section_22_aged_individual",
    });
  });

  it("a question with no qualifying consumer falls back to its readable home, unspotlighted", () => {
    expect(
      readableLawTarget({
        legalId: "us:statutes/26/22#age",
        ruleSource: null,
        citation: "26 USC § 22",
        isQuestion: true,
        consumers: [],
      })
    ).toEqual({
      fileLegalId: "us:statutes/26/22",
      citation: "26 USC § 22",
      ruleName: null,
    });
  });

  it("questions borrow the consumer's file, citation, AND name", () => {
    expect(
      readableLawTarget({
        legalId: "axiom:us-package#legally_separated_under_decree",
        ruleSource: null,
        citation: null,
        isQuestion: true,
        consumers,
      })
    ).toEqual({
      fileLegalId: "us:statutes/26/21",
      citation: "26 USC 21(e)(3)-(4)",
      ruleName: "treated_as_not_married_under_section_21",
    });
  });

  it("a rule with an unreadable home never borrows a consumer's law", () => {
    expect(
      readableLawTarget({
        legalId: "axiom:us-package#synthetic_rule",
        ruleSource: null,
        citation: null,
        isQuestion: false,
        consumers,
      })
    ).toBeNull();
  });

  it("covers null id, source homes, and unreadable consumers", () => {
    expect(
      readableLawTarget({
        legalId: null,
        ruleSource: null,
        citation: null,
        isQuestion: true,
        consumers,
      })
    ).toBeNull();
    // Synthesized package rule citing its statute via `source`.
    expect(
      readableLawTarget({
        legalId: "axiom:us-package#snap_allotment",
        ruleSource: "us:statutes/7/2017#a",
        citation: "7 USC 2017(a)",
        isQuestion: false,
        consumers,
      })
    ).toEqual({
      fileLegalId: "us:statutes/7/2017",
      citation: "7 USC 2017(a)",
      ruleName: "snap_allotment",
    });
    // Consumers in unreadable homes are skipped; none readable → null.
    expect(
      readableLawTarget({
        legalId: "axiom:us-package#some_question",
        ruleSource: null,
        citation: null,
        isQuestion: true,
        consumers: [
          { legalId: "axiom:us-package#composed_rule", source: null },
        ],
      })
    ).toBeNull();
  });

  it("a borrowed citation of two paragraphs links to the whole section", () => {
    const target = readableLawTarget({
      legalId: "axiom:us-package#legally_separated_under_decree",
      ruleSource: null,
      citation: null,
      isQuestion: true,
      consumers,
    })!;
    expect(axiomAppUrlForCitation(target.fileLegalId, target.citation)).toBe(
      "/us/statute/26/21"
    );
  });
});

describe("readableSourceFileLegalId (slash-form sources)", () => {
  it("normalizes slash-form citation paths to colon-form file ids", () => {
    expect(
      readableSourceFileLegalId("us-ny/regulation/18-nycrr/387/14/a/5(a)")
    ).toBe("us-ny:regulations/18-nycrr/387/14/a/5");
    expect(
      readableSourceFileLegalId("us-ny/regulation/18-nycrr/387/14/a/5(b)-(c)")
    ).toBe("us-ny:regulations/18-nycrr/387/14/a/5");
    expect(readableSourceFileLegalId("us/statute/7/2014")).toBe(
      "us:statutes/7/2014"
    );
  });

  it("passes colon-form through and rejects human text", () => {
    expect(readableSourceFileLegalId("us:statutes/7/2014#a")).toBe(
      "us:statutes/7/2014"
    );
    expect(readableSourceFileLegalId("26 USC 21(c)")).toBeNull();
    expect(readableSourceFileLegalId("us/unknown-bucket/x")).toBeNull();
  });

  it("gives package rules with slash-form sources a Read-the-law target", () => {
    expect(
      readableLawTarget({
        legalId: "axiom:us-ny-snap#categorically_eligible",
        ruleSource: "us-ny/regulation/18-nycrr/387/14/a/5(a)",
        citation: "us-ny/regulation/18-nycrr/387/14/a/5(a)",
        isQuestion: false,
        consumers: [],
      })
    ).toEqual({
      fileLegalId: "us-ny:regulations/18-nycrr/387/14/a/5",
      citation: "us-ny/regulation/18-nycrr/387/14/a/5(a)",
      ruleName: "categorically_eligible",
    });
  });
});

describe("curated question citations", () => {
  it("a curated meta.citation beats consumer inference", () => {
    expect(
      readableLawTarget({
        legalId: "us:statutes/26/22#age",
        ruleSource: null,
        citation: "26 USC § 22",
        curatedCitation: "26 USC 22(b)(1)",
        isQuestion: true,
        consumers: [
          {
            legalId: "us:statutes/26/22#some_other_rule",
            source: "26 USC 22(c)(2)",
          },
        ],
      })
    ).toEqual({
      fileLegalId: "us:statutes/26/22",
      citation: "26 USC 22(b)(1)",
      ruleName: null,
    });
  });
});
