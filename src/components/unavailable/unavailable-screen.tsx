"use client";

import { useEffect, useId, useRef, useState } from "react";
import { autoRetryDelaySeconds, retryDelaySeconds } from "@/lib/outage";

// The site's font variables with explicit fallbacks: inside the app the
// shorthand tokens can resolve to nothing and fall back to the app's font.
const SERIF = "var(--font-serif, Georgia), Georgia, \"Times New Roman\", serif";
const MONO = "var(--font-mono, ui-monospace), ui-monospace, Menlo, monospace";

/** One wording on every surface (owner, 2026-12-07): no mention of what is
 *  down or why. Shared with the standalone HTML page (outage-html.ts). */
export const UNAVAILABLE_HEADLINE = "We’re doing some maintenance";
export const UNAVAILABLE_MESSAGE =
  "This page will be back shortly. Please try again in a few minutes.";

export interface UnavailableScreenProps {
  /** "page" fills the content area of a route; "panel" sits inside an app. */
  variant?: "page" | "panel";
  /** The page the visitor asked for (a citation path). Not shown; kept in
   *  the accessible text so a screen reader names the page. */
  subject?: string | null;
  /** Preformatted reference for support (see formatOutageReference). */
  reference?: string | null;
  onRetry: () => void;
  /** True while a retry is in flight. */
  retrying?: boolean;
  /** Failed retries so far; paces the button and the automatic retry. */
  attempt?: number;
  /** Retry quietly on a backoff (15 s, 30 s, 60 s, ... 5 min). */
  autoRetry?: boolean;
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
 * The one "temporarily unavailable" screen: the headline, one short
 * sentence, Try again (retries without a full reload), Go to the home page,
 * a quiet automatic retry with backoff, and one small reference line for
 * support at the bottom. It never renders an error message, a response
 * body or a stack trace: callers pass only the preformatted reference.
 */
export function UnavailableScreen({
  variant = "page",
  subject = null,
  reference = null,
  onRetry,
  retrying = false,
  attempt = 0,
  autoRetry = true,
  focusOnMount = variant === "page",
}: UnavailableScreenProps) {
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
  const buttonLabel = retrying
    ? "Trying again…"
    : paced > 0
      ? `Try again in ${paced} s`
      : "Try again";

  return (
    <section
      aria-labelledby={headingId}
      data-testid="unavailable-screen"
      data-variant={variant}
      className={
        page
          ? "mx-auto w-full max-w-2xl px-5 pt-20 pb-24 md:pt-28"
          : "mx-auto w-full max-w-xl rounded-md border border-[var(--color-rule)] bg-[var(--color-paper-elevated)] p-6 text-[var(--color-ink)] shadow-[0_18px_40px_-28px_rgba(28,25,23,0.35)] md:p-8"
      }
    >
      <div role={page ? "alert" : "status"}>
        <p style={{ fontFamily: MONO }} className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-[var(--color-accent)]">
          <span
            aria-hidden
            className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--color-accent)] motion-safe:animate-pulse"
          />
          Temporarily unavailable
        </p>
        <Heading
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className={`mt-4 text-[var(--color-ink)] outline-none ${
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
          {buttonLabel}
        </button>
        <a
          href="/"
          className={`btn-outline no-underline ${page ? "" : "!px-5 !py-2.5 !text-[0.9rem]"}`}
        >
          Go to the home page
        </a>
      </div>

      {autoRetry ? (
        <p className="mt-4 text-[13px] text-[var(--color-ink-muted)]" aria-live="polite">
          {retrying
            ? "Checking again…"
            : !visible
              ? "Automatic retry is paused while this tab is in the background."
              : `Trying again in ${auto} s.`}
        </p>
      ) : null}

      {reference ? (
        <p style={{ fontFamily: MONO }} className="mt-10 break-words text-[11px] text-[var(--color-ink-muted)]">
          Reference for support: {reference}
        </p>
      ) : null}
    </section>
  );
}
