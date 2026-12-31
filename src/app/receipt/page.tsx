import type { Metadata } from "next";
import { Reveal } from "@/components/landing/reveal";
import { VerifyDemo } from "./verify-demo";
import { SITE_URL } from "@/lib/urls";
import { SITE_NAME } from "@/lib/share";

const description =
  "Check offline whether a signed, time-stamped journal matches the files that your policy covers in one Git commit. You choose which keys you trust.";

export const metadata: Metadata = {
  title: "receipt — verifiable custody of agent-produced records",
  description,
  alternates: { canonical: `${SITE_URL}/receipt` },
  // Without a page-level block, shares take the root layout's generic
  // title and description; give the package its own.
  // No `images` key: the sibling opengraph-image.tsx supplies the card,
  // and an explicit images array here would take precedence over it.
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: "receipt — verifiable custody of agent-produced records",
    description,
    url: `${SITE_URL}/receipt`,
  },
};

// The package homepage — receipt is an auxiliary open-source package for
// anyone shipping agent-produced records, not an Axiom-internal tool. Axiom's
// own usage appears once, as provenance. Copy stays close to the package
// README (the claims are its claims); no version numbers in the page's own
// copy, so nothing drifts between releases — the one version it shows is the
// demo's, and that comes out of the captured run itself.
const provides = [
  {
    mod: "receipt verify",
    what: "The auditor's command. It checks one commit, offline, and fails if a check doesn't pass. Give it an earlier commit too, and it checks that the releases there are still present and unchanged.",
  },
  {
    mod: "receipt.release_chain",
    what: "Checks linked release manifests: signed journals, producer signatures and RFC 3161 timestamps, against the keys and roots in your policy.",
  },
  {
    mod: "receipt.corpus",
    what: "Compares the journal with one committed tree. Your policy names the folders and file endings that count. Each such file needs a current entry, each current entry needs its file, and their digests have to match. Other files count only if the journal lists them by name.",
  },
  {
    mod: "receipt.append_gate",
    what: "Checks a change to an append-only ledger of observations, in one fixed row format. Earlier rows and releases have to stay as they were, and every new row has to be valid in that format.",
  },
  {
    mod: "receipt.sign",
    what: "Signs with Ed25519 and checks signatures. The caller says whether a retired key still counts for old records.",
  },
  {
    mod: "receipt.canonical",
    what: "Writes each supported JSON value in exactly one way, so that signer and verifier hash the same bytes.",
  },
];

export default function ReceiptPage() {
  return (
    <div className="home-deck deck-page relative z-1 pt-32 pb-24 px-8">
      <div className="mx-auto max-w-[960px]">
        <Reveal className="mb-14 max-w-[760px]">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            receipt
          </span>
          <p className="m-0 mb-4 font-mono text-[0.72rem] uppercase tracking-wider text-[var(--color-ink-muted)]">
            This is the software package. Looking for Axiom&apos;s own
            receipts?{" "}
            <a href="/receipts" className="text-[var(--color-accent)] hover:underline">
              axiom.org/receipts
            </a>
          </p>
          <h1 className="heading-page mb-6 mt-2">
            Verifiable custody of agent-produced records
          </h1>
          <p className="font-body text-[1.2rem] leading-relaxed text-[var(--color-ink-secondary)] text-pretty">
            Agents produce records faster than any person can check them:
            encoded law, signed rule files, release histories. A publisher
            lists the published files and their SHA-256 values in a journal,
            then signs and time-stamps each release of it.{" "}
            <code>receipt verify</code> reads a clone, needs no network, and
            tells you whether the files in one commit still match that
            journal. If one check fails, the verdict is FAIL.
          </p>
        </Reveal>

        {/* Install — the whole adoption story is two commands */}
        <Reveal as="section" className="mb-16">
          <pre className="m-0 rounded-md border border-[var(--color-rule)] bg-[var(--color-paper-elevated)] p-5 font-mono text-[0.9rem] leading-relaxed text-[var(--color-ink)] overflow-x-auto">
            {'pip install receipt\nreceipt verify --root . --commit HEAD --policy policy.json \\\n  --expect-policy-sha256 "$POLICY_SHA256"'}
          </pre>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            The policy says which keys, files and checks count. Review it
            yourself and keep its SHA-256. The command then refuses any other
            version.{" "}
            <a
              href="https://github.com/TheAxiomFoundation/receipt#using-it"
              className="text-[var(--color-accent)] hover:underline"
            >
              The README
            </a>{" "}
            links to an example showing every required field.
          </p>
          <p className="mt-3 font-mono text-[0.72rem] uppercase tracking-wider text-[var(--color-ink-muted)]">
            on PyPI as{" "}
            <a
              href="https://pypi.org/project/receipt/"
              className="text-[var(--color-accent)] hover:underline"
            >
              receipt
            </a>{" "}
            · source at{" "}
            <a
              href="https://github.com/TheAxiomFoundation/receipt"
              className="text-[var(--color-accent)] hover:underline"
            >
              github.com/TheAxiomFoundation/receipt
            </a>{" "}
            ·{" "}
            <a
              href="/receipt/api/"
              className="text-[var(--color-accent)] hover:underline"
            >
              API reference
            </a>{" "}
            ·{" "}
            <a
              href="/receipt/paper"
              className="text-[var(--color-accent)] hover:underline"
            >
              Working paper
            </a>
          </p>
        </Reveal>

        {/* The fail-closed behavior, touchable: pick an attack, watch the
            first check that fails stop the run. Refusal strings are the
            package's own. */}
        <Reveal as="section" className="mb-16">
          <h2 className="heading-section m-0 mb-6">Try to slip one past it</h2>
          <p className="m-0 mb-6 max-w-[720px] font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            Pick a case below and read the verdict. Some cases pass, and one
            passes until the auditor names a commit that they recorded
            earlier. The verdict is about the files in the commit it names,
            never about what a working directory happens to hold.
          </p>
          <VerifyDemo />
        </Reveal>

        <Reveal as="section" className="mb-16">
          <h2 className="heading-section m-0 mb-6">What it provides</h2>
          <div className="divide-y divide-[var(--color-rule)] border-y border-[var(--color-rule)]">
            {provides.map((item) => (
              <div
                key={item.mod}
                className="grid grid-cols-[220px_minmax(0,1fr)] gap-6 py-5 max-md:grid-cols-1 max-md:gap-2"
              >
                <p className="m-0 font-mono text-[0.85rem] text-[var(--color-ink)]">
                  {item.mod}
                </p>
                <p className="m-0 font-body text-[0.92rem] leading-relaxed text-[var(--color-ink-secondary)]">
                  {item.what}
                </p>
              </div>
            ))}
          </div>
        </Reveal>

        <Reveal as="section" className="mb-16 max-w-[760px]">
          <h2 className="heading-section mb-3">What a pass doesn&apos;t tell you</h2>
          <ul className="list-disc pl-5 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            <li>Whether the rules express the law correctly.</li>
            <li>Whether the checks that the journal declares really passed.</li>
            <li>Whether this is the latest release, or whether everyone was shown the same history.</li>
            <li>How a release was built. Use your build system&apos;s own attestation for that.</li>
          </ul>
        </Reveal>

        <Reveal as="section" className="mb-16 max-w-[760px]">
          <h2 className="heading-section mb-3">The design principle</h2>
          <p className="font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            You choose whom to trust. Keep your own copy of the policy&apos;s
            SHA-256 and of the last commit that you verified. Without the
            SHA-256, the publisher could choose what gets checked. Without the
            commit, a publisher who holds the signing key could rebuild earlier
            releases, and the check would still pass.
          </p>
        </Reveal>

        <Reveal as="section" className="max-w-[760px]">
          <h2 className="heading-section mb-3">Where it comes from</h2>
          <p className="font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            We built receipt for our own signed records, and we publish it
            because others who ship records made by agents need the same check.
            Our encoder already uses its signature checks, but our law corpus
            doesn&apos;t use the package yet, so you can&apos;t run{" "}
            <code>receipt verify</code> on our own law texts and rule files.
          </p>
          <p className="mt-4 font-mono text-[0.72rem] uppercase tracking-wider text-[var(--color-ink-muted)]">
            Axiom&apos;s own records:{" "}
            <a href="/receipts" className="text-[var(--color-accent)] hover:underline">
              axiom.org/receipts
            </a>
          </p>
        </Reveal>
      </div>
    </div>
  );
}
