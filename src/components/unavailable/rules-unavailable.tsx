/** Says that rules are missing because they didn't load. The law around it
 *  is complete: when that didn't load, the page shows the unavailable
 *  screen instead. */
export function RulesUnavailable() {
  return (
    <p
      role="status"
      data-testid="rules-unavailable"
      className="mt-3 text-sm leading-relaxed text-[var(--color-ink-secondary)]"
    >
      We couldn&apos;t load the rules for this section. Please try again in a
      few minutes.
    </p>
  );
}
