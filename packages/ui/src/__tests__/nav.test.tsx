import { render, screen, fireEvent } from "@testing-library/react";
import { Nav } from "../components/nav";

describe("Nav", () => {
  it("renders the full launch navigation links (pages only, no scroll anchors)", () => {
    render(<Nav />);
    // The app entry is the "Get started" CTA button, not a tab.
    expect(screen.getAllByText("Get started")[0]).toHaveAttribute(
      "href",
      "https://axiom.org/app",
    );
    // "About Axiom" is the About dropdown's first item, never an app link.
    for (const el of screen.getAllByText("About Axiom")) {
      expect(el.closest("a")).toHaveAttribute("href", "/about");
    }
    expect(screen.getAllByText("What's possible").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Validation").length).toBeGreaterThan(0);
    expect(screen.getAllByText("About").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Team").length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("link", { name: "GitHub" }).length,
    ).toBeGreaterThan(0);
    // Landing scroll anchors live on the page, not in the header;
    // Docs is footer-only (contributor audience).
    expect(screen.queryByText("Why")).not.toBeInTheDocument();
    expect(screen.queryByText("Encoding")).not.toBeInTheDocument();
    expect(screen.queryByText("Docs")).not.toBeInTheDocument();
  });

  it("renders the demos dropdown grouped by stakeholder", () => {
    render(<Nav />);
    // Group headers are the demo-gallery row sentences from axiom-demo-shell.
    expect(
      screen.getAllByText("Build government systems on the law").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Ground AI models in citable law").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Simulate policy on real rules").length,
    ).toBeGreaterThan(0);
    // The form builder, the small company checker and the guidance demo are off the gallery.
    expect(screen.queryByText("Build a form")).not.toBeInTheDocument();
    expect(screen.queryByText("Reconcile primary sources")).not.toBeInTheDocument();
    expect(screen.queryByText("Small company checker")).not.toBeInTheDocument();
    // Labels are active phrases, shared with the shell gallery tiles.
    expect(
      screen.getAllByText("Ask about benefits and taxes")[0].closest("a"),
    ).toHaveAttribute("href", "/demos?d=chatbot");
    expect(
      screen.getAllByText("Explore benefits cliffs")[0].closest("a"),
    ).toHaveAttribute("href", "/demos?d=snap");
    expect(screen.getAllByText("All demos")[0].closest("a")).toHaveAttribute(
      "href",
      "/demos",
    );
  });

  // Nav labels are public claims about the demos. The chatbot is an OpenAI
  // model with tool access to the rules engine, giving estimates
  // (finbot-snap-demo), so no label may promise accurate, certified, or
  // official answers.
  it("makes no accuracy or certification claims in demo labels", () => {
    const { container } = render(<Nav />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\baccurate\b/i);
    expect(text).not.toMatch(/\b(certified|verified|official)\b/i);
    expect(text).not.toMatch(/ground truth/i);
  });

  it("renders the Axiom Foundation logo", () => {
    render(<Nav />);
    expect(screen.getByAltText("Axiom Foundation")).toBeInTheDocument();
  });

  it("applies baseUrl to links", () => {
    render(<Nav baseUrl="https://axiom-foundation.org" />);
    expect(screen.getAllByText("About")[0]).toHaveAttribute(
      "href",
      "https://axiom-foundation.org/about",
    );
    expect(screen.getAllByText("Team")[0]).toHaveAttribute(
      "href",
      "https://axiom-foundation.org/team",
    );
  });

  it("orders the About dropdown, with careers in it", () => {
    const { container } = render(<Nav />);
    const order = [
      ["About Axiom", "/about"],
      ["Work with us", "/work-with-us"],
      ["Careers", "/careers"],
      ["Roadmap", "/roadmap"],
      ["Citations", "/citations"],
      ["Slides", "/slides"],
    ];
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    // Each list of the menu (desktop and phone) holds them in this order.
    const first = hrefs.indexOf("/work-with-us");
    expect(hrefs.slice(first - 1, first - 1 + order.length)).toEqual(order.map(([, href]) => href));
    // What's available is a section of the roadmap, so it has no entry.
    expect(hrefs).not.toContain("/available");
    for (const [label, href] of order) {
      for (const el of screen.getAllByText(label)) {
        expect(el.closest("a")).toHaveAttribute("href", href);
      }
    }
  });

  it("lists the slides index under the About dropdown", () => {
    render(<Nav />);
    for (const el of screen.getAllByText("Slides")) {
      expect(el.closest("a")).toHaveAttribute("href", "/slides");
    }
  });

  it("highlights active link based on pathname", () => {
    render(<Nav pathname="/about" />);
    const browseLinks = screen.getAllByText("About");
    // Desktop link should have the persistent-underline active class
    expect(browseLinks[0].className).toContain("is-active");
  });

  it("toggles mobile menu on hamburger click", () => {
    render(<Nav />);
    const hamburger = screen.getByLabelText("Open menu");
    expect(hamburger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(hamburger);
    expect(screen.getByLabelText("Close menu")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("lists About's pages in the mobile menu, under About", () => {
    const { container } = render(<Nav />);
    fireEvent.click(screen.getByLabelText("Open menu"));
    const drawer = container.querySelector("nav.md\\:hidden")!;
    const hrefs = [...drawer.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    const about = hrefs.indexOf("/about");
    // the pages follow About, in the dropdown's order
    expect(hrefs.slice(about, about + 6)).toEqual([
      "/about",
      "/work-with-us",
      "/careers",
      "/roadmap",
      "/citations",
      "/slides",
    ]);
    // the child that repeats About's own link is left out
    expect(hrefs.filter((href) => href === "/about")).toHaveLength(1);
    // the demos' grouped submenu stays collapsed to its one link
    expect(hrefs.filter((href) => href?.startsWith("/demos"))).toEqual(["/demos"]);
  });

  it("renders extra links when provided", () => {
    render(
      <Nav extraLinks={[{ href: "/proposal", label: "Proposal" }]} />,
    );
    expect(screen.getAllByText("Proposal").length).toBeGreaterThan(0);
  });

  it("uses renderLink for internal navigation", () => {
    function TestLink({
      href,
      children,
      className,
    }: {
      href: string;
      children: React.ReactNode;
      className?: string;
    }) {
      return (
        <a href={href} className={className} data-testid="custom-link">
          {children}
        </a>
      );
    }

    render(<Nav renderLink={TestLink} pathname="/about" />);
    const customLinks = screen.getAllByTestId("custom-link");
    expect(customLinks.length).toBeGreaterThan(0);
  });

  it("uses plain <a> with absolute URLs when baseUrl is set", () => {
    render(<Nav baseUrl="https://axiom-foundation.org" />);
    const aboutLink = screen.getAllByText("About")[0];
    expect(aboutLink.tagName).toBe("A");
    expect(aboutLink).toHaveAttribute(
      "href",
      "https://axiom-foundation.org/about",
    );
  });
});
