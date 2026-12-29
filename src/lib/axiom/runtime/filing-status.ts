import type { RootInputSlot } from "@/components/axiom/graph-viewer/api";

/** What the numbers of a federal filing status stand for. */
const CHOICES: NonNullable<RootInputSlot["choices"]> = [
  { value: 0, label: "Single" },
  { value: 1, label: "Married filing jointly" },
  { value: 2, label: "Married filing separately" },
  { value: 3, label: "Head of household" },
  { value: 4, label: "Qualifying surviving spouse" },
];

/** The federal files with this question, by themselves or through a file that
 *  they take in. A number means the same in each of them; where a rule names
 *  fewer than five, the rest fall under everybody else. */
const FILES: ReadonlySet<string> = new Set([
  "us:policies/irs/rev-proc-2025-32/alternative-minimum-tax",
  "us:policies/irs/rev-proc-2025-32/capital-gains",
  "us:policies/irs/rev-proc-2025-32/income-tax-brackets",
  "us:policies/irs/rev-proc-2025-32/standard-deduction",
  "us:statutes/26/1/h",
  "us:statutes/26/1/j",
  "us:statutes/26/21",
  "us:statutes/26/22",
  "us:statutes/26/24",
  "us:statutes/26/24/d",
  "us:statutes/26/24/h",
  "us:statutes/26/25A",
  "us:statutes/26/25B",
  "us:statutes/26/32",
  "us:statutes/26/55",
  "us:statutes/26/63/c",
  "us:statutes/26/63/c/5",
  "us:statutes/26/63/f",
  "us:statutes/26/68",
  "us:statutes/26/86",
  "us:statutes/26/151",
  "us:statutes/26/152/c",
  "us:statutes/26/163/h/4/C/ii/I",
  "us:statutes/26/164/f",
  "us:statutes/26/170/p",
  "us:statutes/26/199A",
  "us:statutes/26/224",
  "us:statutes/26/225",
  "us:statutes/26/1211",
  "us:statutes/26/1222",
  "us:statutes/26/1401",
  "us:statutes/26/1411",
  "us:statutes/26/3101/b/2",
  "us:statutes/26/6012",
  "us:statutes/26/7703",
]);

/** The inputs of a file, with words for its filing status. The number that a
 *  run sends doesn't change. */
export function withFilingStatusWords(root: string, inputs: unknown): unknown {
  if (!Array.isArray(inputs) || !FILES.has(root.split("#")[0]!)) return inputs;
  return (inputs as RootInputSlot[]).map((slot) => (slot.name === "filing_status" && !slot.choices ? { ...slot, choices: CHOICES } : slot));
}
