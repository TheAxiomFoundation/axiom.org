import otherPrograms from "@/data/known-differences/other-programs.json";
import usAzSnap from "@/data/known-differences/us-az-snap.json";

/** A household and the two amounts: what the program gives and what the law gives. */
export interface DifferenceExample {
  household: string;
  program: string;
  correct: string;
  note?: string;
}

export interface LawPoint {
  text: string;
  cite?: string;
}

/** One household or situation for which the program's result is not the law's. */
export interface KnownDifference {
  n: number;
  household: string;
  law: LawPoint[];
  examples: DifferenceExample[];
  /** False when no entry gives the correct result, whatever the conditions. */
  hasEntry: boolean;
  /** What to enter instead, and when: one paragraph each. */
  entry: string[];
}

/** A rule that gives a wrong result, with what it does and when it can be fixed. */
export interface WrongRule extends KnownDifference {
  program: string;
  fix: { work: string; date: string };
}

export interface TwoReadings {
  point: string;
  cite: string;
  household?: string;
  program: string;
  other: string;
}

/** One program's reviewed list of differences from the law (src/data/known-differences/). */
export interface KnownDifferences {
  /** The program bundle's id, as in us-az/snap. */
  id: string;
  program: string;
  period: string;
  checkedOn: string;
  warning: {
    /** What the API's current program for this State gives, when that is not the listed program. */
    served?: string;
    headline: string;
    reason: string;
    example: DifferenceExample;
  };
  useRule: { headline: string; body: string };
  howToRead: string[];
  fixSummary: string;
  rules: WrongRule[];
  refusedMember: { title: string; rows: Array<{ member: string; counts: string; cite: string }>; notes: string[] };
  situations: KnownDifference[];
  situationsFixSummary: string;
  readings: TwoReadings[];
  openReadings: string;
  moreGaps: LawPoint[];
}

/** One wrong result of a program or rule that has no list of its own. */
export interface OtherDifference {
  n: number;
  checkedOn: string;
  /** The program bundles whose page links to this row, as in us-ny/snap. */
  bundles: string[];
  program: string;
  affected: string;
  does: string;
  law: LawPoint[];
  examples: DifferenceExample[];
  instead: string;
  fix: { work: string; date: string };
}

/** One landed rule with a likely wrong result in the case of its example, which changes a program's result. */
export interface WrongLandedRule {
  n: number;
  /** Whether the rule's result comes from a run; if not, from reading the rule. */
  run: boolean;
  bundles: string[];
  program: string;
  /** The rule's output name on rulespec-us main. */
  rule: string;
  does: string;
  law: LawPoint[];
  examples: DifferenceExample[];
}

const LISTS: KnownDifferences[] = [usAzSnap];

export const OTHER_DIFFERENCES_HREF = "/ops/known-differences/other-programs";

/** The reviewed rows for programs without a list of their own. */
export const otherDifferences: { rows: OtherDifference[]; rulesCheckedOn: string; rules: WrongLandedRule[] } = otherPrograms;

/** The list for a program bundle, or null when there is none. */
export function knownDifferences(bundleId: string): KnownDifferences | null {
  return LISTS.find((list) => list.id === bundleId) ?? null;
}

/** The bundle ids that have a list. */
export const knownDifferenceIds = (): string[] => LISTS.map((list) => list.id);

/** The page of a bundle's list, else its first row among the other programs, or null when there is neither. */
export function knownDifferencesHref(bundleId: string): string | null {
  if (knownDifferences(bundleId)) return `/ops/known-differences/${bundleId}`;
  const row = [...otherDifferences.rows, ...otherDifferences.rules].find((other) => other.bundles.includes(bundleId));
  return row ? `${OTHER_DIFFERENCES_HREF}#row-${row.n}` : null;
}
