/** Strings in a scenario are calendar days for declared date inputs only. */
export type FactValue = number | boolean | string;
export type Facts = Record<string, FactValue>;

/** An HTML calendar day, independent of the visitor's time zone. Parsing
 * alone normalizes days like February 30 into the following month. */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 10 || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

/** One answer may fill several slots by name. Every declaration must agree. */
export function dateInputNames(inputs: unknown): Set<string> {
  const dates = new Set<string>();
  const others = new Set<string>();
  if (Array.isArray(inputs)) {
    for (const input of inputs) {
      if (typeof input?.name !== "string") continue;
      (input.dtype === "date" ? dates : others).add(input.name);
    }
  }
  for (const name of others) dates.delete(name);
  return dates;
}
