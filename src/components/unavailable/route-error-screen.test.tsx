import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/";
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => pathname,
}));

import RouteError from "@/app/error";
import { _resetRouteErrorRetries, routeErrorCopy } from "./route-error-screen";

beforeEach(() => {
  _resetRouteErrorRetries();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function serverError(message: string, digest?: string) {
  return Object.assign(new Error(message), digest ? { digest } : {});
}

describe("routeErrorCopy", () => {
  it("names the surface the visitor was on", () => {
    expect(routeErrorCopy("/us-ca/statute/wic/14717.2/c")).toEqual({
      headline: "This law page can’t load right now",
      subject: "us-ca/statute/wic/14717.2/c",
    });
    expect(routeErrorCopy("/app").headline).toBe("The rules app can’t load right now");
    expect(routeErrorCopy("/axiom/graph").headline).toBe("The rules app can’t load right now");
    expect(routeErrorCopy("/ops/flow").headline).toBe("The operations dashboard can’t load right now");
    expect(routeErrorCopy("/about").headline).toBe("This page can’t load right now");
    expect(routeErrorCopy(null).headline).toBe("This page can’t load right now");
  });
});

describe("app/error.tsx", () => {
  it("shows the unavailable screen with the digest, never the error text", () => {
    pathname = "/us/statute/26/21";
    const error = serverError(
      'Supabase returned 522 for corpus.provisions: {"message":"upstream"} at fetch (/srv/x.js:1:1)',
      "3141592653",
    );
    render(<RouteError error={error} reset={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("This law page can’t load right now");
    expect(screen.getByText("us/statute/26/21")).toBeInTheDocument();
    expect(screen.getByText("Reference for support: ref 3141592653")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Supabase|upstream|srv\/x\.js|corpus\.provisions/);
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

  it("falls back to reset without unstable_retry", () => {
    pathname = "/";
    const reset = vi.fn();
    render(<RouteError error={serverError("x")} reset={reset} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledOnce();
  });
});
