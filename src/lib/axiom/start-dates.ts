import data from "@/data/known-differences/start-dates.json";

/** One kind of start date that the rule's own source does not support. */
export interface StartDateClass {
  id: string;
  name: string;
  start: string;
  modules: number;
  /** How many of them a program file reads. */
  readByProgram: number;
  effect: string;
}

export const ARIZONA_ROLES = {
  arizona: "Arizona rule file that the result uses",
  federal: "Federal rule that the result uses",
  unused: "Not used by the result",
} as const;

export interface ArizonaStart {
  rule: string;
  role: keyof typeof ARIZONA_ROLES;
  start: string;
  /** The date that the source page states, or null when it states none. */
  supported: string | null;
  effect: string;
}

/** The reviewed count of start dates without support (src/data/known-differences/start-dates.json). */
export interface StartDates {
  checkedOn: string;
  /** The rulespec-us commit that was checked. */
  commit: string;
  modules: { all: number; checked: number; refused: number; notCheckable: number };
  placeholder: { all: number; notCheckable: number };
  classes: StartDateClass[];
  /** Every file with the placeholder that a program reads, checked or not. */
  placeholderRead: number;
  placeholderPrograms: Array<{ program: string; modules: number }>;
  arizona: {
    bundle: string;
    /** The Arizona files that the program's results use, and how many of them are on this list. */
    outputs: number;
    refusedOutputs: number;
    rows: ArizonaStart[];
    /** Households with an answer when every start on the list moves to the date that our source supports. */
    test: { households: number; rows: Array<{ months: string; answers: number }> };
  };
}

export const startDates = data as StartDates;

export const START_DATES_HREF = "/ops/known-differences/start-dates";
