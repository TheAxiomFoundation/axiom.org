import { formatOutageReference, statusFromMessage } from "@/lib/outage";

export const OUTAGE_NOTE_TEXT = "Temporarily unavailable. Please try again in a few minutes.";

/**
 * One calm line for a part of a page whose data did not load, where a full
 * unavailable screen would be too much (a board on /ops, a list inside a
 * page). The raw error stays out: only an HTTP status found in it is shown,
 * in the reference for support.
 */
export function OutageNote({
  error,
  className,
}: {
  /** The server-side error text; read only for its HTTP status. */
  error?: string | null;
  className?: string;
}) {
  const reference = formatOutageReference({ status: statusFromMessage(error) });
  return (
    <p className={className} role="status" data-testid="outage-note">
      {OUTAGE_NOTE_TEXT}
      {reference ? (
        <span className="mt-1 block font-mono text-[11px] opacity-75">
          Reference for support: {reference}
        </span>
      ) : null}
    </p>
  );
}
