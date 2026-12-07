import { formatOutageReference, statusFromMessage } from "@/lib/outage";

/** One wording on every surface (owner, 2026-12-07): short, no detail. */
export const OUTAGE_NOTE_TEXT = "We’re doing some maintenance. Please try again in a few minutes.";

/** The note beside a saved copy shown instead of live data. */
export function outageSavedText(savedFrom: string): string {
  return `We’re doing some maintenance. Showing the last saved data, from ${savedFrom}.`;
}

/**
 * One short line for a part of a page whose data did not load, where a full
 * unavailable screen would be too much (a board on /ops, a list inside a
 * page). The raw error stays out; an HTTP status found in it goes in a data
 * attribute for support, never on screen.
 */
export function OutageNote({
  error,
  savedFrom = null,
  className,
}: {
  /** The server-side error text; read only for its HTTP status. */
  error?: string | null;
  /** When the saved copy shown instead of live data was read. */
  savedFrom?: string | null;
  className?: string;
}) {
  const reference = formatOutageReference({ status: statusFromMessage(error) });
  return (
    <p
      className={className}
      role="status"
      data-testid="outage-note"
      data-reference={reference ?? undefined}
    >
      {savedFrom ? outageSavedText(savedFrom) : OUTAGE_NOTE_TEXT}
    </p>
  );
}
