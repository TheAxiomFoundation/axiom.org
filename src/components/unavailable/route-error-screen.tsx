"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { formatOutageReference } from "@/lib/outage";
import { UnavailableScreen } from "./unavailable-screen";

/** Automatic retries of a server error before the screen waits for a press. */
export const MAX_AUTO_RETRIES = 5;

// Failed retries per path. An error boundary may render a fresh instance
// after each failed retry, so the count lives outside the component.
const failedRetries = new Map<string, number>();

/** Test hook. */
export function _resetRouteErrorRetries() {
  failedRetries.clear();
}

/**
 * The body of every error.tsx: a server or client error under the route
 * shows the unavailable screen. Only a server error (one with a digest) is
 * retried automatically, at most MAX_AUTO_RETRIES times; after that, and for
 * a client-side exception (a code bug a retry will not fix), the screen
 * waits for Try again. The digest (a hash, never the message) goes in the
 * screen's data attribute only; the error itself goes to the console. The
 * page is marked noindex: a boundary that renders after the streamed shell
 * leaves the status at 200.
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
    <>
      <meta name="robots" content="noindex" />
      <UnavailableScreen
        reference={formatOutageReference({ digest: error.digest })}
        attempt={attempt}
        autoRetry={!!error.digest && attempt < MAX_AUTO_RETRIES}
        onRetry={() => {
          failedRetries.set(key, attempt + 1);
          (retry ?? reset)();
        }}
      />
    </>
  );
}
