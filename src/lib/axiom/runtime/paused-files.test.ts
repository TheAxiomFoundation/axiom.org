// @vitest-environment node
import { describe, expect, it } from "vitest";
import corpusSubtrees from "@/lib/axiom/corpus-subtrees.json";
import { PAUSED_FILES, pausedFileAmong } from "./paused-files";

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
