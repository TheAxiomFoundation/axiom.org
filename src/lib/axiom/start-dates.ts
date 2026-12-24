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

export interface ArizonaStart {
  rule: string;
  /** An output module of the program, or a module that one of them uses. */
  role: "output" | "used";
  start: string;
  /** The date that the source page states, or null when it states none. */
  supported: string | null;
  months: string;
}

/** The reviewed count of start dates without support (src/data/known-differences/start-dates.json). */
export interface StartDates {
  checkedOn: string;
  /** The rulespec-us commit that was checked. */
  commit: string;
  modules: { all: number; checked: number; refused: number; notCheckable: number };
  placeholder: { all: number; notCheckable: number };
  classes: StartDateClass[];
  placeholderPrograms: Array<{ program: string; modules: number }>;
  arizona: { bundle: string; outputs: number; refusedOutputs: number; rows: ArizonaStart[] };
}

export const startDates = data as StartDates;

export const START_DATES_HREF = "/ops/known-differences/start-dates";
