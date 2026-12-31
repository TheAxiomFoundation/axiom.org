import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXPLORE } from "../journey-digital/data";
import { CAPTIONS } from "../journey-lamplight/captions";
import { USERS } from "./layout";
import { JourneyLive, PhoneSummary } from "./journey-live";

/** A screen that answers yes to the media queries holding one of `yes`. */
function screenThatMatches(...yes: string[]) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: yes.some((y) => query.includes(y)),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

afterEach(() => vi.restoreAllMocks());

describe("the story on a phone", () => {
  it("lists the eight steps, each with its link, then the last picture", () => {
    render(<PhoneSummary />);
    const steps = within(screen.getAllByRole("list")[0]).getAllByRole("listitem");
    expect(steps).toHaveLength(CAPTIONS.length);
    steps.forEach((step, i) => {
      expect(within(step).getByRole("heading", { level: 3 })).toHaveTextContent(CAPTIONS[i].title);
      // the last step's link is the button under the picture
      if (i < steps.length - 1) expect(within(step).getByRole("link")).toHaveAttribute("href", EXPLORE[i].href);
      else expect(within(step).queryByRole("link")).toBeNull();
    });
    for (const g of USERS) expect(screen.getByRole("link", { name: new RegExp(g.who) })).toHaveAttribute("href", g.href);
    expect(screen.getByText("The same answer")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /explore the full demo gallery/i })).toHaveLength(1);
  });

  it("shows the summary alone on a narrow screen", () => {
    screenThatMatches("max-width: 899px");
    const { container } = render(<JourneyLive />);
    expect(container.querySelector(".jp-summary")).not.toBeNull();
    expect(container.querySelector(".js-story")).toBeNull();
    expect(container.querySelector(".jv-pick")).toBeNull();
  });

  it("keeps the story at rest on a wide screen with reduced motion", () => {
    screenThatMatches("min-width: 900px", "prefers-reduced-motion");
    const { container } = render(<JourneyLive />);
    expect(container.querySelector(".js-story")).not.toBeNull();
    expect(container.querySelector(".jp-summary")).toBeNull();
  });

  it("claims nothing is certified, signed or sealed", () => {
    const { container } = render(<PhoneSummary />);
    expect(container.textContent).not.toMatch(/\b(certified|signed|sealed)\b/i);
  });
});
