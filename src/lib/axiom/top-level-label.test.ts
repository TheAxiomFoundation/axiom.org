import { describe, expect, it } from "vitest";
import { topLevelLabel } from "./top-level-label";

describe("topLevelLabel", () => {
  it.each([
    ["us", "statute", "26", "Title 26"],
    ["us", "regulation", "7", "Title 7"],
    // A Massachusetts chapter, an Iowa chapter, an act by its year.
    ["us-ma", "statute", "62", "62"],
    ["us-ia", "statute", "422", "422"],
    ["nz", "statute", "2007", "2007"],
    // States whose codes have Titles.
    ["us-co", "statute", "39", "Title 39"],
    ["us-oh", "statute", "57", "Title 57"],
    ["us-de", "regulation", "16", "Title 16"],
    // The same state's regulations need not have them.
    ["us-co", "regulation", "10", "10"],
    ["us", "statute", "constitution", "constitution"],
    ["us", "constructor", "1", "1"],
  ])("%s/%s/%s is %s", (jurisdiction, docType, segment, label) => {
    expect(topLevelLabel(jurisdiction, docType, segment)).toBe(label);
  });
});
