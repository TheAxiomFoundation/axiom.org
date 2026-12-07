"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { formatOutageReference } from "@/lib/outage";
import { UnavailableScreen } from "./unavailable-screen";

// Failed retries per path. An error boundary may render a fresh instance
// after each failed retry, so the count lives outside the component.
const failedRetries = new Map<string, number>();

/** Test hook. */
export function _resetRouteErrorRetries() {
  failedRetries.clear();
}

/**
 * The body of every error.tsx: a server or client error under the route
 * shows the unavailable screen. Only the error's digest (a hash, never the
 * message) goes in the reference line; the error itself goes to the console.
 */
export function RouteErrorScreen({
  error,
  reset,
  retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  /** Next 16's unstable_retry: refresh the route's server data, then reset. */
  retry?: () => void;
}) {
  const pathname = usePathname();
  const key = pathname ?? "/";
  const [attempt] = useState(() => failedRetries.get(key) ?? 0);

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <UnavailableScreen
      reference={formatOutageReference({ digest: error.digest })}
      attempt={attempt}
      onRetry={() => {
        failedRetries.set(key, attempt + 1);
        (retry ?? reset)();
      }}
    />
  );
}
