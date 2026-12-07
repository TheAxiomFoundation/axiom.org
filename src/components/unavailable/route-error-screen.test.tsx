import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/";
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => pathname,
}));

import RouteError from "@/app/error";
import GlobalError from "@/app/global-error";
import { _resetRouteErrorRetries, MAX_AUTO_RETRIES } from "./route-error-screen";

beforeEach(() => {
  _resetRouteErrorRetries();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function serverError(message: string, digest?: string) {
  return Object.assign(new Error(message), digest ? { digest } : {});
}

describe("app/error.tsx", () => {
  it("shows the unavailable screen with the digest, never the error text", () => {
    pathname = "/us/statute/26/21";
    const error = serverError(
      'Supabase returned 522 for corpus.provisions: {"message":"upstream"} at fetch (/srv/x.js:1:1)',
      "3141592653",
    );
    render(<RouteError error={error} reset={vi.fn()} />);
    // One wording on every surface, also on a law path.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("We’re doing some maintenance");
    expect(screen.getByText("This page will be back shortly. Please try again in a few minutes.")).toBeInTheDocument();
    // The digest stays out of sight, in a data attribute for support.
    expect(screen.getByTestId("unavailable-screen")).toHaveAttribute("data-reference", "ref 3141592653");
    expect(document.body.textContent).not.toMatch(/Supabase|upstream|srv\/x\.js|corpus\.provisions|database|our side|3141592653|Reference/);
    // The error itself goes to the console for support.
    expect(console.error).toHaveBeenCalledWith(error);
  });

  it("retries with Next's refresh-and-reset when it is given, and paces the next press", () => {
    pathname = "/ops";
    const reset = vi.fn();
    const retry = vi.fn();
    render(<RouteError error={serverError("x")} reset={reset} unstable_retry={retry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(reset).not.toHaveBeenCalled();
    // The boundary renders again after a failed retry: the next press waits.
    cleanup();
    render(<RouteError error={serverError("x")} reset={reset} unstable_retry={retry} />);
    expect(screen.getByRole("button", { name: "Try again in 2 s" })).toBeDisabled();
  });

  it("marks the page noindex", () => {
    render(<RouteError error={serverError("x", "1")} reset={vi.fn()} />);
    // React hoists the tag into the head.
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  });

  it("retries a server error by itself, and stops after the fifth try", () => {
    vi.useFakeTimers();
    pathname = "/us/statute/26/21";
    const retry = vi.fn();
    for (let attempt = 0; attempt < MAX_AUTO_RETRIES; attempt++) {
      render(<RouteError error={serverError("x", "abc")} reset={vi.fn()} unstable_retry={retry} />);
      act(() => { vi.advanceTimersByTime(300_000); });
      expect(retry).toHaveBeenCalledTimes(attempt + 1);
      cleanup();
    }
    // Five tries done: the same screen, waiting for a press.
    render(<RouteError error={serverError("x", "abc")} reset={vi.fn()} unstable_retry={retry} />);
    act(() => { vi.advanceTimersByTime(600_000); });
    expect(retry).toHaveBeenCalledTimes(MAX_AUTO_RETRIES);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("We’re doing some maintenance");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(MAX_AUTO_RETRIES + 1);
  });

  it("does not retry a client-side exception by itself", () => {
    vi.useFakeTimers();
    pathname = "/ops";
    const retry = vi.fn();
    render(<RouteError error={new TypeError("x is undefined")} reset={vi.fn()} unstable_retry={retry} />);
    act(() => { vi.advanceTimersByTime(600_000); });
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("gives a path its five automatic tries again after it rendered once", () => {
    vi.useFakeTimers();
    pathname = "/us/statute/26/32";
    const retry = vi.fn();
    for (let attempt = 0; attempt < MAX_AUTO_RETRIES; attempt++) {
      render(<RouteError error={serverError("x", "abc")} reset={vi.fn()} unstable_retry={retry} />);
      act(() => { vi.advanceTimersByTime(300_000); });
      cleanup();
    }
    expect(retry).toHaveBeenCalledTimes(MAX_AUTO_RETRIES);
    // The route rendered: the screen went away and nothing replaced it.
    act(() => { vi.advanceTimersByTime(0); });
    // A later failure starts again at the first quiet retry (15 s).
    render(<RouteError error={serverError("y", "def")} reset={vi.fn()} unstable_retry={retry} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(retry).toHaveBeenCalledTimes(MAX_AUTO_RETRIES + 1);
  });

  it("counts a failed retry when the boundary keeps the same screen with a new error", () => {
    vi.useFakeTimers();
    pathname = "/ops";
    const retry = vi.fn();
    const { rerender } = render(<RouteError error={serverError("x", "a1")} reset={vi.fn()} unstable_retry={retry} />);
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(retry).toHaveBeenCalledOnce();
    rerender(<RouteError error={serverError("x", "a2")} reset={vi.fn()} unstable_retry={retry} />);
    // Second failure: the button waits 2 s and the next quiet retry 30 s.
    expect(screen.getByRole("button", { name: "Try again in 2 s" })).toBeDisabled();
    act(() => { vi.advanceTimersByTime(29_000); });
    expect(retry).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("has one plain home page link under the button; the root-layout screen has none", () => {
    pathname = "/";
    render(<RouteError error={serverError("x", "1")} reset={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    cleanup();
    render(<GlobalError error={serverError("x", "1")} reset={vi.fn()} />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("falls back to reset without unstable_retry", () => {
    pathname = "/";
    const reset = vi.fn();
    render(<RouteError error={serverError("x")} reset={reset} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledOnce();
  });
});
