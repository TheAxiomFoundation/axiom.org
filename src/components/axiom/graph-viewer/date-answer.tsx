import { isCalendarDay, type FactValue } from "@/lib/axiom/runtime/facts";

/** Keep the browser's calendar day verbatim. A sample or default never
 * fills the field, and clearing it removes the answer. */
export function DateAnswer({ value, onChange, className, label, disabled }: {
  value: FactValue | undefined;
  onChange: (day: string | undefined) => void;
  className?: string;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="date"
      className={className}
      aria-label={label}
      disabled={disabled}
      value={typeof value === "string" ? value : ""}
      onChange={event => onChange(isCalendarDay(event.target.value) ? event.target.value : undefined)}
    />
  );
}
