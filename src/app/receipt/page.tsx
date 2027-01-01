import type { Metadata } from "next";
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
const provides = [
  {
    mod: "receipt verify",
    what: "The auditor's command checks one commit offline. To compare releases, pass the earlier commit you recorded with --base-ref. This requires --expect-commit with the full lowercase ID of the commit under review. The clone must contain both commits. The earlier one must be an ancestor of the other.",
  },
  {
    mod: "receipt.release_chain",
    what: "Checks hash-linked release manifests in a directory. It verifies producer signatures and RFC 3161 timestamps on the manifests. By default it checks each journal hash against the rows released so far. If you use a different anchor directory, set enforce_production_pins=True to keep checking the pins in your ChainSpec.",
  },
  {
    mod: "receipt.corpus",
    what: "Compares the journal with one committed tree. Every file matching your policy's folders and file endings needs a current entry. Each current file entry, including each path attested by name, needs a file with the matching SHA-256. Paths marked removed must be absent. The journal must include all required attestations and check declarations.",
  },
  {
    mod: "receipt.append_gate",
    what: "Checks an append-only observation ledger in Axiom's thesis-facts format. It checks all rows, with extra checks after the frozen prefix. With a base commit, data changes must preserve earlier rows and releases. Gate-only changes skip the row and release checks. They cannot alter the ledger, its prefix file or unclassified release paths.",
  },
  {
    mod: "receipt.sign",
    what: "Signs with Ed25519 and checks signatures. You must set allow_legacy on each keyring check. Use allow_legacy=False for new records. With allow_legacy=True, retired keys can count for any record, regardless of age.",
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
            checks the covered files in one commit against that journal,
            offline. If one check fails, the verdict is FAIL.
          </p>
        </Reveal>

        {/* Install and verify */}
        <Reveal as="section" className="mb-16">
          <pre className="m-0 rounded-md border border-[var(--color-rule)] bg-[var(--color-paper-elevated)] p-5 font-mono text-[0.9rem] leading-relaxed text-[var(--color-ink)] overflow-x-auto">
            {'pip install receipt\nreceipt verify --root . --commit HEAD --policy policy.json \\\n  --expect-policy-sha256 "$POLICY_SHA256"'}
          </pre>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            Use a POSIX system with Python 3.11+, Git 2.36+ and OpenSSL 3.0+
            available as <code>openssl</code> on <code>PATH</code>. Receipt
            refuses LibreSSL. The optional <code>--verify-objects</code> check
            needs Git 2.50+ built with <code>SHA1_DC</code>.
          </p>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            Run the example at the root of a full Git clone of the published
            records. Receipt requires a working tree and SHA-1 object IDs.
            It refuses shallow clones. In GitHub Actions, set{" "}
            <code>fetch-depth: 0</code>.
          </p>
          <p className="mt-3 font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            The policy says which keys, files and checks count. Review{" "}
            <code>policy.json</code> independently and save its SHA-256 outside
            the clone. Point <code>--policy</code> at the file and set{" "}
            <code>POLICY_SHA256</code> to that saved value
            (64 lowercase hex digits). Receipt hashes the file&apos;s exact
            bytes and refuses a mismatch before parsing it.{" "}
            <a
              href="https://github.com/TheAxiomFoundation/receipt#using-it"
              className="text-[var(--color-accent)] hover:underline"
            >
              The README
            </a>{" "}
            links to an example policy. Use your own fingerprints and paths.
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
              Whether the declared checks ran or passed. Receipt never reruns
              them. Even a required check can be marked <code>waived</code>{" "}
              with a waiver set digest or <code>not-run</code> with a reason.
            </li>
            <li>
              Whether history was ever rewritten. Without <code>--base-ref</code>,
              Receipt skips the history check. With both commits pinned, it
              compares release files only at those two commits. Each file in
              the earlier release and manifest directories must still have
              the same path, bytes and Git mode.
            </li>
            <li>
              Whether your working directory matches the verified commit.
              Local edits and line ending conversions can change the files
              you see.
            </li>
            <li>
              Whether the anchor set is one you trust. Set{" "}
              <code>anchor_set_sha256</code> in your pinned policy to a digest
              you trust, or supply it with <code>--expect-anchor-set</code> alongside{" "}
              <code>--expect-policy-sha256</code>.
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
