import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_AUTO_RETRIES, UnavailableScreen } from "./unavailable-screen";
import { RefreshingUnavailable } from "./refreshing-unavailable";
import { OutageNote } from "./outage-note";

const refresh = vi.fn();
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  refresh.mockReset();
  delete (document as { visibilityState?: unknown }).visibilityState;
});

describe("UnavailableScreen (page)", () => {
  it("says it plainly: an alert with the headline, one sentence and Try again, nothing else", () => {
    render(<UnavailableScreen subject="us-ca/statute/wic/14717.2/c" onRetry={vi.fn()} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("We’re doing some maintenance");
    expect(alert).toHaveTextContent("This page will be back shortly. Please try again in a few minutes.");
    // The path is not shown; it stays in the accessible text only.
    expect(screen.getByText("Page: us-ca/statute/wic/14717.2/c")).toHaveClass("sr-only");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByTestId("unavailable-screen")).toHaveTextContent(
      "We’re doing some maintenanceThis page will be back shortly. Please try again in a few minutes.Page: us-ca/statute/wic/14717.2/cTry again",
      { normalizeWhitespace: true },
    );
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(document.body.textContent).not.toMatch(/database|our side|connection|Still working|Temporarily unavailable|Trying again in|Reference/);
  });

  it("moves focus to the headline so keyboard and screen reader users land on it", () => {
    render(<UnavailableScreen onRetry={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("keeps the reference in a data attribute, never on screen", () => {
    render(<UnavailableScreen onRetry={vi.fn()} reference="HTTP 503 · mirror_unavailable" />);
    expect(screen.getByTestId("unavailable-screen")).toHaveAttribute("data-reference", "HTTP 503 · mirror_unavailable");
    expect(document.body.textContent).not.toMatch(/503|mirror_unavailable|Reference/);
    cleanup();
    render(<UnavailableScreen onRetry={vi.fn()} />);
    expect(screen.getByTestId("unavailable-screen")).not.toHaveAttribute("data-reference");
  });

  it("retries quietly after 15 s, with no countdown on screen", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} />);
    expect(screen.queryByText(/Trying again in/)).toBeNull();
    act(() => { vi.advanceTimersByTime(14_000); });
    expect(onRetry).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("backs off: after two failed attempts the next automatic retry waits 60 s", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} attempt={2} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(onRetry).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("does not count down or retry while the tab is hidden", () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} />);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("shows a retry in flight on the button and does not retry twice", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} retrying />);
    const button = screen.getByRole("button", { name: "Try again" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe("automatic retry cap", () => {
  it("stops retrying by itself after MAX_AUTO_RETRIES failed attempts; the button still works", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} attempt={MAX_AUTO_RETRIES - 1} />);
    act(() => { vi.advanceTimersByTime(300_000); });
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    onRetry.mockReset();
    render(<UnavailableScreen onRetry={onRetry} attempt={MAX_AUTO_RETRIES} />);
    act(() => { vi.advanceTimersByTime(3_600_000); });
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("caps RefreshingUnavailable at five automatic refreshes", () => {
    vi.useFakeTimers();
    render(<RefreshingUnavailable />);
    // The route never comes back: each refresh counts as a failed attempt.
    for (let i = 0; i < 10; i++) act(() => { vi.advanceTimersByTime(3_600_000); });
    expect(refresh).toHaveBeenCalledTimes(MAX_AUTO_RETRIES);
  });
});

describe("UnavailableScreen (panel)", () => {
  it("is a status inside an app: an h2 and no focus move", () => {
    render(<UnavailableScreen variant="panel" onRetry={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("We’re doing some maintenance");
    expect(screen.queryByRole("alert")).toBeNull();
    const heading = screen.getByRole("heading", { level: 2, name: "We’re doing some maintenance" });
    expect(heading).not.toHaveFocus();
  });
});

describe("RefreshingUnavailable", () => {
  it("retries with router.refresh, not a full reload", () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
    try {
      render(<RefreshingUnavailable />);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(refresh).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});

describe("OutageNote", () => {
  it("is one short line, with the saved copy's time when there is one", () => {
    render(<OutageNote error="Supabase returned 522 for encodings.x" />);
    const note = screen.getByTestId("outage-note");
    expect(note).toHaveTextContent(/^We’re doing some maintenance\. Please try again in a few minutes\.$/);
    expect(note).toHaveAttribute("data-reference", "HTTP 522");
    cleanup();
    render(<OutageNote savedFrom="Dec 7, 14:05 UTC" />);
    expect(screen.getByTestId("outage-note")).toHaveTextContent(
      /^We’re doing some maintenance\. Showing the last saved data, from Dec 7, 14:05 UTC\.$/,
    );
  });
});
