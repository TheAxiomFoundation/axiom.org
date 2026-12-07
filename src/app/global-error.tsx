"use client";

import "./globals.css";
import { RouteErrorScreen } from "@/components/unavailable/route-error-screen";

/**
 * The last boundary: the root layout itself failed, so this renders its own
 * document. Same screen, without the site chrome.
 */
export default function GlobalError({
  error,
  reset,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  unstable_retry?: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <main>
          <RouteErrorScreen error={error} reset={reset} retry={unstable_retry} />
        </main>
      </body>
    </html>
  );
}
