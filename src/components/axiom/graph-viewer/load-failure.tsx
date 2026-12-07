import { useEffect, useState } from "react";
import { UnavailableScreen } from "@/components/unavailable/unavailable-screen";
import { retryDelaySeconds } from "@/lib/outage";
import type { LoadFailure } from "./api";

export { retryDelaySeconds };

const TITLES: Record<LoadFailure["kind"], string> = {
  unavailable: "Temporarily unavailable",
  not_found: "Not available",
  client: "This could not be loaded",
  unknown: "Something went wrong",
};

/**
 * A failed load, said calmly. An outage (the API or the database did not
 * answer) shows the site's unavailable screen as a panel where the graph
 * would be: a headline, the sentence, Try again with backoff, a quiet
 * automatic retry and one reference line for support. Other failures keep
 * the compact notice. A response body is never rendered.
 */
export function LoadFailureNotice({
  failure,
  attempt,
  onRetry,
}: {
  failure: LoadFailure;
  /** Retries already made for this failure. */
  attempt: number;
  onRetry: () => void;
}) {
  const [remaining, setRemaining] = useState(() => retryDelaySeconds(attempt));
  useEffect(() => {
    setRemaining(retryDelaySeconds(attempt));
  }, [attempt, failure]);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setRemaining((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining]);

  if (failure.kind === "unavailable") {
    return (
      <div className="load-failure-panel">
        <UnavailableScreen
          variant="panel"
          headline="The rules graph can’t load right now"
          message={failure.message}
          reference={failure.reference}
          attempt={attempt}
          onRetry={onRetry}
        />
      </div>
    );
  }
  return (
    <div className="status error" role="alert">
      <strong className="status-title">{TITLES[failure.kind]}</strong>
      <span className="status-message">{failure.message}</span>
      <button
        type="button"
        className="status-retry"
        disabled={remaining > 0}
        onClick={onRetry}
      >
        {remaining > 0 ? `Retry in ${remaining} s` : "Retry"}
      </button>
      {failure.reference && (
        <small className="status-reference">Reference for support: {failure.reference}</small>
      )}
    </div>
  );
}
