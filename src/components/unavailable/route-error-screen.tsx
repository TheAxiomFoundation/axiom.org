"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo } from "react";
import { formatOutageReference } from "@/lib/outage";
import { UnavailableScreen } from "./unavailable-screen";

/** Automatic retries of a server error before the screen waits for a press. */
export const MAX_AUTO_RETRIES = 5;

// Failed retries per path. After a failed retry the boundary may keep this
// instance (with a new error) or mount a fresh one, so the count lives
// outside the component and is read again for each new error.
const failedRetries = new Map<string, number>();
// A screen that unmounts and is not replaced right away means the route
// rendered: its count is cleared, so a later failure gets its automatic
// tries again. A failed retry that mounts a fresh screen cancels the clear.
const pendingClears = new Map<string, ReturnType<typeof setTimeout>>();

/** Test hook. */
export function _resetRouteErrorRetries() {
  failedRetries.clear();
  for (const timer of pendingClears.values()) clearTimeout(timer);
  pendingClears.clear();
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
  homeLink = false,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  /** Next 16's unstable_retry: refresh the route's server data, then reset. */
  retry?: () => void;
  /** Show the plain home page link (error.tsx; global-error has none). */
  homeLink?: boolean;
}) {
  const pathname = usePathname();
  const key = pathname ?? "/";
  // Read again for each new error (a failed retry may keep this instance).
  const attempt = useMemo(() => failedRetries.get(key) ?? 0, [key, error]);

  useEffect(() => {
    console.error(error);
  }, [error]);

  useEffect(() => {
    const pending = pendingClears.get(key);
    if (pending) clearTimeout(pending);
    pendingClears.delete(key);
    return () => {
      pendingClears.set(
        key,
        setTimeout(() => {
          pendingClears.delete(key);
          failedRetries.delete(key);
        }, 0),
      );
    };
  }, [key]);

  return (
    <>
      <meta name="robots" content="noindex" />
      <UnavailableScreen
        reference={formatOutageReference({ digest: error.digest })}
        attempt={attempt}
        autoRetry={!!error.digest && attempt < MAX_AUTO_RETRIES}
        homeLink={homeLink}
        onRetry={() => {
          failedRetries.set(key, attempt + 1);
          (retry ?? reset)();
        }}
      />
    </>
  );
}
