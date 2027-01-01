import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Reveal } from "@/components/landing/reveal";
import { VerifyDemo } from "./verify-demo";
import { SITE_URL } from "@/lib/urls";
import { SITE_NAME } from "@/lib/share";

const description =
  "Check offline whether the files your policy covers in one Git commit match a journal backed by signed, time-stamped release manifests. You choose which keys you trust.";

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
// own usage appears once, as provenance. The demo gets its package version
// from the captured run.
const provides: { mod: string; what: ReactNode }[] = [
  {
    mod: "receipt verify",
    what: (
      <>
        Checks one commit, offline. To check that the releases you saw before
        are still there unchanged, give{" "}
        <code className="whitespace-nowrap">--base-ref</code> the commit that
        you recorded, and{" "}
        <code className="whitespace-nowrap">--expect-commit</code> the full ID
        of the commit under review.
      </>
    ),
  },
  {
    mod: "receipt.release_chain",
    what: (
      <>
        Checks hash-linked release manifests in a directory: the
        producer&apos;s signatures, the RFC 3161 time stamps and, by default,
        each journal hash against the rows released so far. If you name your
        own anchor directory, always set{" "}
        <code>enforce_production_pins=True</code>.
      </>
    ),
  },
  {
    mod: "receipt.corpus",
    what: (
      <>
        Compares the journal with the files in one commit. Your policy names
        the folders and file endings that count. Each such file needs a
        current entry, each current entry needs its file, and their SHA-256
        values have to match. Files whose latest entry says removed have to
        be gone. Other files are compared only if the journal lists them by
        name. <code>verify_declarations</code> checks that every required
        check is declared.
      </>
    ),
  },
  {
    mod: "receipt.append_gate",
    what: "Checks the rows of an append-only ledger of observations, in one fixed format. If the rows change and you name an earlier commit, it also checks that the rows and releases of that commit stayed as they were. A pass speaks only for the kind of change that its result line names.",
  },
  {
    mod: "receipt.sign",
    what: (
      <>
        Signs with Ed25519 and checks signatures. Set{" "}
        <code className="whitespace-nowrap">allow_legacy=False</code> for new
        records. Use <code>True</code> only for old, unchangeable records that
        another source dates before the key change.
      </>
    ),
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
            lists the published files and their SHA-256 values in a journal.
            For each release, they sign and time-stamp a manifest that
            includes the journal&apos;s SHA-256. <code>receipt verify</code>{" "}
            checks the files that your policy covers in one commit against
            that journal, offline. If any step fails, the verdict is FAIL.
          </p>
        </Reveal>

        {/* Install and verify */}
        <Reveal as="section" className="mb-16">
          <pre className="m-0 rounded-md border border-[var(--color-rule)] bg-[var(--color-paper-elevated)] p-5 font-mono text-[0.9rem] leading-relaxed text-[var(--color-ink)] overflow-x-auto">
            {'pip install receipt\nreceipt verify --root . --commit HEAD --policy policy.json \\\n  --expect-policy-sha256 "$POLICY_SHA256"'}
          </pre>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            Run it at the root of a full Git clone. You need a publisher who
            ships records in Receipt&apos;s format. We don&apos;t publish our
            own law texts and rule files that way yet. To see real verdicts
            now, use the recorded runs below.
          </p>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            The policy is a JSON file that says which keys, files and checks
            count. Write it yourself, or take the publisher&apos;s and check
            every value against an independent source, the key
            fingerprints above all. Then run{" "}
            <code>shasum -a 256 policy.json</code>, keep the 64 digits outside
            the clone and set <code>POLICY_SHA256</code> to them. Receipt
            refuses a policy with any other content.{" "}
            <a
              href="https://github.com/TheAxiomFoundation/receipt/blob/v0.7.0/tests/policy.json"
              className="text-[var(--color-accent)] hover:underline"
            >
              This example
            </a>{" "}
            shows every required field. Its fingerprints are placeholders.
          </p>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            Receipt runs on Linux and macOS, with Python 3.11+, Git 2.36+ and
            OpenSSL 3.0+. If <code>openssl version</code> says LibreSSL, as on
            a Mac without another OpenSSL, install OpenSSL and put it first on
            your <code>PATH</code>. Receipt refuses LibreSSL and shallow
            clones, so set <code>fetch-depth: 0</code> in GitHub Actions. The
            command exits with 0 only on a PASS. A FAIL can also come from
            your set-up. The reason stands above the verdict.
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
            Pick a case below and read the result. Try “regenerate everything”
            to see a chain pass on first contact. Add <code>--base-ref</code>{" "}
            and <code>--expect-commit</code> to see the history check catch
            the change.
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
            <li>
              What the other files in the commit say. Receipt compares only
              the contents of files that your policy covers or that the
              journal lists by name.
            </li>
            <li>
              Whether the declared checks ran or passed. Receipt doesn&apos;t
              run them again. The output marks each one that the publisher
              declared as waived or not run. A required check can be among
              them.
            </li>
            <li>
              Whether history was ever rewritten. Without <code>--base-ref</code>,
              Receipt doesn&apos;t compare commits. With it, Receipt compares
              the releases at two commits and nothing in between.
            </li>
            <li>
              Whether your working directory matches the verified commit.
              Local edits and line ending conversions can change the files
              you see.
            </li>
            <li>
              Whether the key and root files are, byte for byte, the ones you
              reviewed. Your policy pins each key and root. To pin the files
              too, add{" "}
              <code>anchor_set_sha256</code> to the policy before you take its
              SHA-256.
            </li>
            <li>Whether this is the latest release, or whether everyone was shown the same history.</li>
            <li>How a release was built. Use your build system&apos;s own attestation for that.</li>
          </ul>
        </Reveal>

        <Reveal as="section" className="mb-16 max-w-[760px]">
          <h2 className="heading-section mb-3">The design principle</h2>
          <p className="font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            You choose whom to trust. Keep your own copy of the policy&apos;s
            SHA-256 and of the last commit that you verified. Without the
            SHA-256, the publisher could choose what gets checked. Without a
            comparison to that commit, a publisher who holds the signing key
            could rebuild earlier releases, get fresh timestamps and still pass.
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
