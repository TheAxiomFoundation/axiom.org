"use client";

import { RouteErrorScreen } from "@/components/unavailable/route-error-screen";

/**
 * Any page that throws (a database or API read that failed or timed out)
 * shows the unavailable screen inside the site chrome, instead of Next's
 * default "Application error" text.
 */
export default function RouteError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  unstable_retry?: () => void;
}) {
  return <RouteErrorScreen error={error} reset={reset} retry={unstable_retry} homeLink />;
}
