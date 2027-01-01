import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SITE_URL } from "@/lib/urls";
import ReceiptPage, { metadata } from "./page";

import { TRANSCRIPTS } from "./verify-transcripts";

const PROVIDED = [
  "receipt verify",
  "receipt.release_chain",
  "receipt.corpus",
  "receipt.append_gate",
  "receipt.sign",
  "receipt.canonical",
];

describe("receipt package page", () => {
  it("renders the package headline and the two-command install story", () => {
    render(<ReceiptPage />);

    expect(
      screen.getByRole("heading", {
        name: /verifiable custody of agent-produced records/i,
      })
    ).toBeInTheDocument();
    expect(screen.getByText(/^pip install receipt/).textContent).toBe(
      'pip install receipt\nreceipt verify --root . --commit HEAD --policy policy.json \\\n  --expect-policy-sha256 "$POLICY_SHA256"'
    );
    expect(screen.getByRole("link", { name: "The README" })).toHaveAttribute(
      "href", "https://github.com/TheAxiomFoundation/receipt#using-it"
    );
  });

  it("puts the clone, tools and source of the policy digest beside the command", () => {
    render(<ReceiptPage />);
    const install = screen.getByText(/^pip install receipt/).closest("section")!;
    expect(install).toHaveTextContent("POSIX system with Python 3.11+, Git 2.36+ and OpenSSL 3.0+");
    expect(install).toHaveTextContent("openssl on PATH");
    expect(install).toHaveTextContent("--verify-objects check needs Git 2.50+ built with SHA1_DC");
    expect(install).toHaveTextContent("root of a full Git clone");
    expect(install).toHaveTextContent("refuses shallow clones");
    expect(install).toHaveTextContent("Review policy.json independently and save its SHA-256 outside the clone");
    expect(install).toHaveTextContent("set POLICY_SHA256 to that saved value (64 lowercase hex digits)");
    expect(install).toHaveTextContent("refuses a mismatch before parsing");
  });

  it("lists the command and five modules in order without labels", () => {
    const { container } = render(<ReceiptPage />);
    const section = screen.getByRole("heading", { name: "What it provides" }).closest("section")!;
    expect(Array.from(section.querySelectorAll("p:first-child"), p => p.textContent)).toEqual(PROVIDED);
    for (const mod of ["chain", "tsa", "attest", "ratchet", "chronology"]) {
      expect(container).not.toHaveTextContent(`receipt.${mod}`);
    }
  });

  it("links the package's public surfaces", () => {
    render(<ReceiptPage />);

    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://pypi.org/project/receipt/");
    expect(hrefs).toContain("https://github.com/TheAxiomFoundation/receipt");
    expect(hrefs).toContain("/receipt/api/");
    expect(hrefs).toContain("/receipts");
  });
});

describe("receipt package share card", () => {
  // The sibling opengraph-image.tsx supplies the image. An explicit
  // images key here would take precedence over it, so the block
  // carries everything else and no images.
  it("sets a complete openGraph that leaves the image to opengraph-image", () => {
    expect(metadata.openGraph).toEqual({
      type: "website",
      siteName: "Axiom Foundation",
      title: "receipt — verifiable custody of agent-produced records",
      description:
        "Check offline whether the files your policy covers in one Git commit match a journal backed by signed, time-stamped release manifests. You choose which keys you trust.",
      url: `${SITE_URL}/receipt`,
    });
    expect(metadata.openGraph).not.toHaveProperty("images");
    expect(metadata).not.toHaveProperty("twitter");
    expect(metadata.description).toBe(metadata.openGraph?.description);
  });
});

it("uses a pinned JSON policy in the install example and every recorded command", () => {
  render(<ReceiptPage />);
  const commands = Object.values(TRANSCRIPTS).flatMap(pins =>
    Object.values(pins).map(run => run.command)
  );
  for (const command of [screen.getByText(/^pip install receipt/).textContent, ...commands]) {
    expect(command).not.toMatch(/--spec|spec\.py/);
    expect(command).toMatch(/--policy \S*policy\.json/);
    expect(command).toContain("--expect-policy-sha256");
  }
});

it("lists the questions a pass leaves open", () => {
  render(<ReceiptPage />);
  const section = screen.getByRole("heading", { name: "What a pass doesn't tell you" }).closest("section")!;
  expect(Array.from(section.querySelectorAll("li"), li => li.textContent)).toEqual([
    "Whether the rules express the law correctly.",
    "Whether the declared checks ran or passed. Receipt never reruns them. Even a required check can be marked waived with a waiver set digest or not-run with a reason.",
    "Whether history was ever rewritten. Without --base-ref, Receipt skips the history check. With both commits pinned, it compares release files only at those two commits. Each file in the earlier release and manifest directories must still have the same path, bytes and Git mode.",
    "Whether your working directory matches the verified commit. Local edits and line ending conversions can change the files you see.",
    "Whether the anchor set is one you trust. Set anchor_set_sha256 in your pinned policy to a digest you trust, or supply it with --expect-anchor-set alongside --expect-policy-sha256.",
    "Whether this is the latest release, or whether everyone was shown the same history.",
    "How a release was built. Use your build system's own attestation for that.",
  ]);
});
