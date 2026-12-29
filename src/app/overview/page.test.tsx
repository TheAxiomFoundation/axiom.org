import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LICENSE_LINKS } from "@/lib/licenses";
import OverviewRedirect from "./page";

vi.mock("next/navigation", () => ({
  permanentRedirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

describe("/overview", () => {
  it("redirects to /work-with-us", () => {
    expect(() => OverviewRedirect()).toThrow("redirect:/work-with-us");
  });
});

// The page is retired; the PDF it offered is still published, so links
// already sent keep opening.
describe("Overview PDF", () => {
  // The rulespec-* repos moved from CC BY 4.0 to CC0 1.0 on 2026-11-25. The
  // PDF print source must say CC0, and may not keep the old attribution
  // condition for the encodings.
  it("dedicates the encodings under CC0 1.0 in the PDF", () => {
    expect(LICENSE_LINKS.encodings).toBe(
      "https://creativecommons.org/publicdomain/zero/1.0/",
    );
    const html = readFileSync(
      join(process.cwd(), "pdf/overview/axiom-overview.html"),
      "utf8",
    ).replace(/<!--[\s\S]*?-->/g, "");
    expect(html).toMatch(/encodings to the public domain under CC0 1\.0/);
    expect(html).toMatch(/engine, encoder, oracles, and site under MIT/);
    expect(html).not.toMatch(/cc by|attribution|our software/i);
  });

  // The PDF is one page (pdf/overview/README.md). The text of the rendered
  // PDF is compressed, so the render step checks it with pdftotext; this
  // guards the page count of the copy we publish.
  it("publishes a one-page overview PDF", () => {
    const pdf = readFileSync(
      join(process.cwd(), "public/Axiom-Foundation-Overview.pdf"),
    ).toString("latin1");
    expect(pdf.match(/\/Type \/Pages\b[\s\S]{0,200}?\/Count (\d+)/)?.[1]).toBe("1");
  });

  // The test above reads the print source; the download is a separate file.
  // pdf/overview/published-pdf.json pins the pair, so a stale PDF (say, the
  // CC BY version) can't ship behind updated HTML. See pdf/overview/README.md.
  it("publishes the PDF rendered from the current print source", () => {
    const sha = (path: string) =>
      createHash("sha256").update(readFileSync(join(process.cwd(), path))).digest("hex");
    const stamp = JSON.parse(
      readFileSync(join(process.cwd(), "pdf/overview/published-pdf.json"), "utf8"),
    );
    expect({
      html: sha("pdf/overview/axiom-overview.html"),
      pdf: sha("public/Axiom-Foundation-Overview.pdf"),
    }).toEqual({ html: stamp.html, pdf: stamp.pdf });
  });
});
