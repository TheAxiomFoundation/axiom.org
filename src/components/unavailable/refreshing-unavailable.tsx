"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { UnavailableScreen, type UnavailableScreenProps } from "./unavailable-screen";

/** The app router, or null where none is mounted (a test render, a page
 *  rendered outside the router); the screen then retries with a reload. */
function useOptionalRouter(): ReturnType<typeof useRouter> | null {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

/**
 * The unavailable screen for a server-rendered page. Try again (and the
 * quiet automatic retry) re-renders the route on the server with
 * router.refresh(), without a full reload. When the data answers again the
 * route renders its content and this screen goes away; while it stays, each
 * finished retry counts as one more failed attempt for the backoff.
 */
export function RefreshingUnavailable(
  props: Omit<UnavailableScreenProps, "onRetry" | "retrying" | "attempt">,
) {
  const router = useOptionalRouter();
  const [pending, startTransition] = useTransition();
  const [attempt, setAttempt] = useState(0);
  const waiting = useRef(false);

  useEffect(() => {
    if (pending || !waiting.current) return;
    waiting.current = false;
    setAttempt((value) => value + 1);
  }, [pending]);

  return (
    <UnavailableScreen
      {...props}
      attempt={attempt}
      retrying={pending}
      onRetry={() => {
        if (!router) {
          window.location.reload();
          return;
        }
        waiting.current = true;
        startTransition(() => router.refresh());
      }}
    />
  );
}
