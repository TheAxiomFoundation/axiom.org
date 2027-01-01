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
    expect(screen.getByRole("link", { name: "This example" })).toHaveAttribute(
      "href", "https://github.com/TheAxiomFoundation/receipt/blob/v0.7.0/tests/policy.json"
    );
  });

  it("says beside the command whose records, which policy and which tools it needs", () => {
    render(<ReceiptPage />);
    const install = screen.getByText(/^pip install receipt/).closest("section")!;
    expect(install).toHaveTextContent("root of a full Git clone");
    expect(install).toHaveTextContent("We don't publish our own law texts and rule files that way yet.");
    expect(install).toHaveTextContent("use the recorded runs below");
    expect(install).toHaveTextContent("Write it yourself, or take the publisher's and check every value against an independent source");
    expect(install).toHaveTextContent("run shasum -a 256 policy.json, keep the 64 digits outside the clone and set POLICY_SHA256 to them");
    expect(install).toHaveTextContent("Python 3.11+, Git 2.36+ and OpenSSL 3.0+");
    expect(install).toHaveTextContent("Receipt refuses LibreSSL and shallow clones");
    expect(install).toHaveTextContent("A FAIL can also come from your set-up.");
  });

  it("lists the command and five modules in order without labels", () => {
    const { container } = render(<ReceiptPage />);
    const section = screen.getByRole("heading", { name: "What it provides" }).closest("section")!;
    expect(Array.from(section.querySelectorAll("p:first-child"), p => p.textContent)).toEqual(PROVIDED);
    for (const mod of ["chain", "tsa", "attest", "ratchet", "chronology"]) {
      expect(container).not.toHaveTextContent(`receipt.${mod}`);
    }
  });

  it("names the condition in the row of each part that has one", () => {
    render(<ReceiptPage />);
    const section = screen.getByRole("heading", { name: "What it provides" }).closest("section")!;
    const row = (mod: string) => Array.from(section.querySelectorAll("p:first-child")).find((p) => p.textContent === mod)!.parentElement!;
    for (const [mod, words] of [
      ["receipt verify", "give --base-ref the commit that you recorded, and --expect-commit the full ID of the commit under review"],
      ["receipt.release_chain", "If you name your own anchor directory, always set enforce_production_pins=True."],
      ["receipt.corpus", "Other files are compared only if the journal lists them by name. verify_declarations checks that every required check is declared."],
      ["receipt.append_gate", "If the rows change and you name an earlier commit, it also checks"],
      ["receipt.append_gate", "A pass speaks only for the kind of change that its result line names."],
      ["receipt.sign", "Use True only for old, unchangeable records that another source dates before the key change."],
    ] as const) expect(row(mod)).toHaveTextContent(words);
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
    "What the other files in the commit say. Receipt compares only the contents of files that your policy covers or that the journal lists by name.",
    "Whether the declared checks ran or passed. Receipt doesn't run them again. The output marks each one that the publisher declared as waived or not run. A required check can be among them.",
    "Whether history was ever rewritten. Without --base-ref, Receipt doesn't compare commits. With it, Receipt compares the releases at two commits and nothing in between.",
    "Whether your working directory matches the verified commit. Local edits and line ending conversions can change the files you see.",
    "Whether the key and root files are, byte for byte, the ones you reviewed. Your policy pins each key and root. To pin the files too, add anchor_set_sha256 to the policy before you take its SHA-256.",
    "Whether this is the latest release, or whether everyone was shown the same history.",
    "How a release was built. Use your build system's own attestation for that.",
  ]);
});
