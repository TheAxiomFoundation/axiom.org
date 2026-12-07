import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UnavailableScreen } from "./unavailable-screen";
import { RefreshingUnavailable } from "./refreshing-unavailable";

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
  it("says it plainly: an alert with the headline, the sentence, Try again and the pages that still work", () => {
    render(<UnavailableScreen headline="This law page can’t load right now" subject="us-ca/statute/wic/14717.2/c" onRetry={vi.fn()} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Temporarily unavailable");
    expect(alert).toHaveTextContent("This law page can’t load right now");
    expect(alert).toHaveTextContent("The problem is on our side, not with your connection.");
    expect(screen.getByText("us-ca/statute/wic/14717.2/c")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("heading", { level: 2, name: "Still working" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /About Axiom/ })).toHaveAttribute("href", "/about");
  });

  it("moves focus to the headline so keyboard and screen reader users land on it", () => {
    render(<UnavailableScreen onRetry={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("shows one reference line only when there is one", () => {
    render(<UnavailableScreen onRetry={vi.fn()} reference="HTTP 503 · mirror_unavailable" />);
    expect(screen.getByText("Reference for support: HTTP 503 · mirror_unavailable")).toBeInTheDocument();
    cleanup();
    render(<UnavailableScreen onRetry={vi.fn()} />);
    expect(screen.queryByText(/Reference for support/)).toBeNull();
  });

  it("retries quietly after 15 s, and announces the countdown politely", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} />);
    expect(screen.getByText("We will try again on our own in 15 s.")).toHaveAttribute("aria-live", "polite");
    act(() => { vi.advanceTimersByTime(14_000); });
    expect(onRetry).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("backs off: after two failed attempts the next automatic retry waits 60 s", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} attempt={2} />);
    expect(screen.getByRole("button", { name: "Try again in 4 s" })).toBeDisabled();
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
    expect(screen.getByText(/paused while this tab is in the background/)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("shows a retry in flight on the button and does not retry twice", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<UnavailableScreen onRetry={onRetry} retrying />);
    const button = screen.getByRole("button", { name: "Trying again…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe("UnavailableScreen (panel)", () => {
  it("is a status inside an app: an h2, no focus move, no home button", () => {
    render(<UnavailableScreen variant="panel" headline="The rules graph can’t load right now" onRetry={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Temporarily unavailable");
    expect(screen.queryByRole("alert")).toBeNull();
    const heading = screen.getByRole("heading", { level: 2, name: "The rules graph can’t load right now" });
    expect(heading).not.toHaveFocus();
    expect(screen.queryByRole("link", { name: "Go to the home page" })).toBeNull();
  });
});

describe("RefreshingUnavailable", () => {
  it("retries with router.refresh, not a full reload", () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
    try {
      render(<RefreshingUnavailable headline="This list of laws can’t load right now" />);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(refresh).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});
