import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SITE_URL } from "@/lib/urls";
import ReceiptPaperPage, { metadata } from "./page";

describe("receipt working paper wrapper", () => {
  it("renders the paper headline and the manuscript embed", () => {
    render(<ReceiptPaperPage />);

    expect(
      screen.getByRole("heading", {
        name: /verifiable custody of agent-produced records/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByTitle("receipt working paper manuscript")
    ).toBeInTheDocument();
  });

  it("keeps the iframe and every manuscript link on one version param", () => {
    const { container } = render(<ReceiptPaperPage />);

    const sources = [
      container.querySelector("iframe")?.getAttribute("src"),
      ...Array.from(container.querySelectorAll("a"))
        .map((a) => a.getAttribute("href"))
        .filter((href) => href?.includes("/receipt/paper/web/")),
    ];

    expect(sources.length).toBeGreaterThanOrEqual(4);
    const versions = new Set(
      sources.map((src) => src?.split("?v=")[1] ?? "MISSING")
    );
    expect(versions.size).toBe(1);
    expect(versions.has("MISSING")).toBe(false);
  });

  it("links the package page and the repository", () => {
    render(<ReceiptPaperPage />);

    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/receipt");
    expect(hrefs).toContain("https://github.com/TheAxiomFoundation/receipt");
  });
});

describe("receipt working paper share card", () => {
  // The page's openGraph replaces the root layout's wholesale; before it
  // named an image, shares rendered a large card with no image.
  it("sets a complete article openGraph with the brand card", () => {
    expect(metadata.openGraph).toEqual({
      type: "article",
      title: "receipt: verifiable custody of agent-produced records",
      description:
        "What an offline check of signed records can establish, and what it can't.",
      url: `${SITE_URL}/receipt/paper`,
      siteName: "Axiom Foundation",
      images: ["/og-image.png"],
    });
    expect(metadata).not.toHaveProperty("twitter");
  });
});

it("explains the scope of the paper and which package it describes", () => {
  render(<ReceiptPaperPage />);
  const intro = "What an offline check of signed records can establish, and what it can't.";
  expect(metadata.description).toBe(intro);
  expect(screen.getByText(
    `${intro} The paper was written for an earlier version of the package.`
  )).toBeInTheDocument();
});
