"use client";

import { useEffect, useId, useRef, useState } from "react";
import { autoRetryDelaySeconds, retryDelaySeconds } from "@/lib/outage";

// The site's font variables with explicit fallbacks: inside the app the
// shorthand tokens can resolve to nothing and fall back to the app's font.
const SERIF = "var(--font-serif, Georgia), Georgia, \"Times New Roman\", serif";

/** One wording on every surface (owner, 2026-12-07): no mention of what is
 *  down or why. Shared with the standalone HTML page (outage-html.ts). */
export const UNAVAILABLE_HEADLINE = "We’re doing some maintenance";
export const UNAVAILABLE_MESSAGE =
  "This page will be back shortly. Please try again in a few minutes.";

/** Automatic retries before the screen waits for a press of Try again. */
export const MAX_AUTO_RETRIES = 5;

export interface UnavailableScreenProps {
  /** "page" fills the content area of a route; "panel" sits inside an app. */
  variant?: "page" | "panel";
  /** The page the visitor asked for (a citation path). Not shown; kept in
   *  the accessible text so a screen reader names the page. */
  subject?: string | null;
  /** Preformatted reference for support (see formatOutageReference). Not
   *  shown: kept in a data attribute only, no internal codes on screen. */
  reference?: string | null;
  onRetry: () => void;
  /** True while a retry is in flight. */
  retrying?: boolean;
  /** Failed retries so far; paces the button and the automatic retry. */
  attempt?: number;
  /** Retry quietly on a backoff (15 s, 30 s, 60 s, ... 5 min), with no
   *  countdown on screen, while `attempt` is below MAX_AUTO_RETRIES. */
  autoRetry?: boolean;
  /** One plain "Go to the home page" link under the button (the route
   *  error screen; not the root-layout one). */
  homeLink?: boolean;
  /** Move keyboard focus to the headline when the screen appears. */
  focusOnMount?: boolean;
}

function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

/**
 * The one "temporarily unavailable" screen, short and plain (owner,
 * 2026-12-07): the headline, one sentence and Try again (retries without a
 * full reload), with a quiet automatic retry on a backoff, and at most one
 * plain home page link. Nothing else is on screen: no label, no countdown,
 * no codes. The preformatted reference
 * for support stays in a data attribute; an error message, a response body
 * or a stack trace is never rendered.
 */
export function UnavailableScreen({
  variant = "page",
  subject = null,
  reference = null,
  onRetry,
  retrying = false,
  attempt = 0,
  autoRetry: autoRetryAllowed = true,
  homeLink = false,
  focusOnMount = variant === "page",
}: UnavailableScreenProps) {
  // After MAX_AUTO_RETRIES failed attempts only the button retries.
  const autoRetry = autoRetryAllowed && attempt < MAX_AUTO_RETRIES;
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const visible = useDocumentVisible();
  const [paced, setPaced] = useState(() => retryDelaySeconds(attempt));
  const [auto, setAuto] = useState(() => autoRetryDelaySeconds(attempt));

  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  // A new failed attempt restarts both clocks.
  useEffect(() => {
    setPaced(retryDelaySeconds(attempt));
    setAuto(autoRetryDelaySeconds(attempt));
  }, [attempt]);

  // One tick a second while a clock runs; a hidden tab does not count
  // down or retry.
  const counting = paced > 0 || (autoRetry && auto > 0);
  useEffect(() => {
    if (retrying || !visible || !counting) return;
    const timer = window.setInterval(() => {
      setPaced((value) => Math.max(0, value - 1));
      if (autoRetry) setAuto((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [counting, autoRetry, retrying, visible]);

  const onRetryRef = useRef(onRetry);
  onRetryRef.current = onRetry;
  useEffect(() => {
    if (autoRetry && auto <= 0 && !retrying && visible) onRetryRef.current();
  }, [auto, autoRetry, retrying, visible]);

  const page = variant === "page";
  // A panel sits inside a page that has its own h1.
  const Heading = page ? "h1" : "h2";

  return (
    <section
      aria-labelledby={headingId}
      data-testid="unavailable-screen"
      data-variant={variant}
      data-reference={reference ?? undefined}
      className={
        page
          ? "mx-auto w-full max-w-2xl px-5 pt-20 pb-24 md:pt-28"
          : "mx-auto w-full max-w-xl rounded-md border border-[var(--color-rule)] bg-[var(--color-paper-elevated)] p-6 text-[var(--color-ink)] shadow-[0_18px_40px_-28px_rgba(28,25,23,0.35)] md:p-8"
      }
    >
      <div role={page ? "alert" : "status"}>
        <Heading
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className={`text-[var(--color-ink)] outline-none ${
            page ? "text-[clamp(1.75rem,4.2vw,2.5rem)] leading-[1.15]" : "text-[1.5rem] leading-tight"
          }`}
          style={{ fontFamily: SERIF, fontWeight: 400 }}
        >
          {UNAVAILABLE_HEADLINE}
        </Heading>
        <p
          className={`mt-4 max-w-[36rem] leading-relaxed text-[var(--color-ink-secondary)] ${
            page ? "text-[1.0625rem]" : "text-[0.95rem]"
          }`}
        >
          {UNAVAILABLE_MESSAGE}
        </p>
        {subject ? <span className="sr-only">Page: {subject}</span> : null}
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={`btn-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] disabled:cursor-default disabled:opacity-60 disabled:hover:transform-none ${
            page ? "" : "!px-5 !py-2.5 !text-[0.9rem]"
          }`}
          disabled={retrying || paced > 0}
          aria-busy={retrying || undefined}
          onClick={onRetry}
        >
          Try again
        </button>
      </div>
      {homeLink ? (
        <p className="mt-6 text-[0.95rem]">
          <a href="/" className="text-[var(--color-ink-secondary)] underline underline-offset-4">
            Go to the home page
          </a>
        </p>
      ) : null}
    </section>
  );
}
