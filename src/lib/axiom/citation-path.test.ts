import { describe, expect, it } from "vitest";
import { belowPattern, enDashCitationSegments, orValue } from "./citation-path";

const EN = String.fromCharCode(0x2013);

describe("enDashCitationSegments", () => {
  it("swaps every hyphen in the segments after the document type", () => {
    expect(
      enDashCitationSegments(["us", "statute", "42", "1395w-113", "a-1-b"])
    ).toEqual(["us", "statute", "42", `1395w${EN}113`, `a${EN}1${EN}b`]);
  });

  it("keeps the jurisdiction slug and the document type as given", () => {
    expect(enDashCitationSegments(["us-mt", "doc-type", "15-1-1"])).toEqual([
      "us-mt",
      "doc-type",
      `15${EN}1${EN}1`,
    ]);
  });

  it("returns the same segments when there is no hyphen to swap", () => {
    expect(enDashCitationSegments(["us", "statute", "26", "32"])).toEqual([
      "us",
      "statute",
      "26",
      "32",
    ]);
    expect(enDashCitationSegments(["us-mt"])).toEqual(["us-mt"]);
    expect(enDashCitationSegments([])).toEqual([]);
  });
});

it("belowPattern lets the wildcards of a path stand for themselves", () => {
  expect(belowPattern("us/statute/26/32")).toBe("us/statute/26/32/*");
  expect(belowPattern("us/policy/tax_credit/3%\\")).toBe(
    "us/policy/tax\\_credit/3\\%\\\\/*",
  );
});

describe("orValue", () => {
  it.each([
    ["us/statute/26/32", "us/statute/26/32"],
    ["us-la/statute/47:297.4", "us-la/statute/47:297.4"],
    ["us/statute/26/32(a)", '"us/statute/26/32(a)"'],
    ["us/statute/a,b/*", '"us/statute/a,b/*"'],
    ['us/a"b\\c', '"us/a\\"b\\\\c"'],
  ])("writes %s as %s", (value, written) => {
    expect(orValue(value)).toBe(written);
  });
});
