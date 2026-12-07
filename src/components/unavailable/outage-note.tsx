import { formatOutageReference, statusFromMessage } from "@/lib/outage";

/**
 * One calm line for a part of a page whose data did not load, where a full
 * unavailable screen would be too much (a board on /ops, a list inside a
 * page). The raw error stays out: only an HTTP status found in it is shown,
 * in the reference for support.
 */
export function OutageNote({
  what,
  error,
  after,
  className,
}: {
  /** What did not load, as the subject of a sentence ("Encoding telemetry"). */
  what: string;
  /** The server-side error text; read only for its HTTP status. */
  error?: string | null;
  /** A sentence that follows, such as when the part recovers. */
  after?: string;
  className?: string;
}) {
  const reference = formatOutageReference({ status: statusFromMessage(error) });
  return (
    <p className={className} role="status" data-testid="outage-note">
      {what} is not reachable right now. This is on our side.
      {after ? ` ${after}` : ""}
      {reference ? (
        <span className="mt-1 block font-mono text-[11px] opacity-75">
          Reference for support: {reference}
        </span>
      ) : null}
    </p>
  );
}
