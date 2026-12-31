import type { Metadata } from "next";
import { Reveal } from "@/components/landing/reveal";
import { SITE_URL } from "@/lib/urls";
import { AsOf } from "@/components/as-of";
import { LEDGER_AS_OF, MANIFESTS_AS_OF, WAIVER_JOIN_AS_OF } from "@/lib/verification-evidence";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Receipts — Axiom Foundation",
    description:
      "Everything Axiom publishes carries the evidence to re-verify it, offline, without asking us. Trust anchors live in the verifier's own committed code, never in configuration we could swap.",
  }),
  alternates: { canonical: `${SITE_URL}/receipts` },
};

// Every row links a PUBLIC surface — the receipt is only a receipt if a
// stranger can follow it. (ops is private; the certified ledger is public
// at /api/axiom/certified, which proxies axiom-api's ledger read.)
const receipts = [
  {
    name: "The receipt package",
    what:
      "The machinery that writes them: append-only hash-chained manifests, dual RFC 3161 time witnesses, pinned Ed25519 signatures, and one offline fail-closed command — receipt verify. An open-source package anyone can adopt; it has its own page.",
    href: "/receipt",
    label: "axiom.org/receipt",
  },
  {
    name: "The working paper",
    what:
      "What an offline check of agent-produced records establishes and refuses to establish, why trust anchors live in the verifier's own code, and the four evidence classes behind the package. Manuscript, PDF, and the code it describes.",
    href: "/receipt/paper",
    label: "axiom.org/receipt/paper",
  },
  {
    name: "Releases",
    what:
      "Engine releases ship checksums and build attestations. Verify the binary you downloaded against the attestation log with commodity tools before you run it.",
    href: "https://github.com/TheAxiomFoundation/axiom-rules-engine/releases",
    label: "axiom-rules-engine/releases",
  },
  {
    name: "Encodings",
    asOf: WAIVER_JOIN_AS_OF,
    what:
      "Every rule has a source line, and modules carry companion tests. CI runs a module's tests unless it sits on a public waiver list: 1,940 rulespec-us modules carried an active validation waiver on October 2, 2026, and they hold 23,735 of our 34,810 US rules (rule counts as of September 28). The repositories are the receipt: the citations, the tests, the waiver list, and their history are public.",
    href: "https://github.com/TheAxiomFoundation/rulespec-us",
    label: "rulespec-us",
  },
  {
    name: "Validation",
    what:
      "Encodings are compared with other calculators and datasets in the open, and the disagreements are recorded.",
    href: "https://github.com/TheAxiomFoundation/axiom-oracles",
    label: "axiom-oracles",
  },
  {
    name: "Certification",
    asOf: LEDGER_AS_OF,
    what:
      "A program certifies only when axiom-oracles computes all four premises — conformant, exercised, closed, executable — true with zero open defects, and no flag is set by hand. None passes yet. The API serves a rule as certified only when it is in the certified ledger, where every entry records its evidence mode, computed or attested, and pins its evidence. That ledger is empty. The emptiness is the credibility.",
    href: "/api/axiom/certified",
    label: "the certified ledger",
  },
];

export default function ReceiptsPage() {
  return (
    <div className="home-deck deck-page relative z-1 pt-32 pb-24 px-8">
      <div className="mx-auto max-w-[960px]">
        <Reveal className="mb-14 max-w-[760px]">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            Receipts
          </span>
          <p className="m-0 mb-4 font-mono text-[0.72rem] uppercase tracking-wider text-[var(--color-ink-muted)]">
            These are Axiom&apos;s records. Looking for the receipt software
            package?{" "}
            <a href="/receipt" className="text-[var(--color-accent)] hover:underline">
              axiom.org/receipt
            </a>
          </p>
          <h1 className="heading-page mb-6 mt-2">We show our receipts</h1>
          <p className="font-body text-[1.2rem] leading-relaxed text-[var(--color-ink-secondary)] text-pretty">
            Everything Axiom publishes carries the evidence to re-verify it,
            offline, without asking us. Trust anchors live in the
            verifier&apos;s own committed code, never in configuration we could
            swap.
          </p>
        </Reveal>

        <Reveal as="section" className="mb-20">
          <div className="divide-y divide-[var(--color-rule)] border-y border-[var(--color-rule)]">
            {receipts.map((item) => (
              <div
                key={item.name}
                className="grid grid-cols-[200px_minmax(0,1fr)] gap-6 py-6 max-md:grid-cols-1 max-md:gap-2"
              >
                <div>
                  <p className="m-0 font-mono text-[0.85rem] text-[var(--color-ink)]">
                    {item.name}
                  </p>
                  <a
                    href={item.href}
                    className="font-mono text-[0.72rem] text-[var(--color-accent)] hover:underline"
                  >
                    {item.label}
                  </a>
                </div>
                <p className="m-0 font-body text-[0.95rem] leading-relaxed text-[var(--color-ink-secondary)]">
                  {item.what}
                  <AsOf>{item.asOf}</AsOf>
                </p>
              </div>
            ))}
          </div>
        </Reveal>

        <Reveal as="section">
          <h2 className="heading-section mb-3">What&apos;s next</h2>
          <p className="max-w-[720px] font-body text-[1rem] leading-relaxed text-[var(--color-ink-secondary)]">
            We intend to publish the agent logs behind the rules our encoder
            wrote. In September 2026, about 16,300 of our 34,810 US rules
            matched a signed manifest that names the encoder&apos;s apply step.
            About 15,300 more (mostly the generated US tariff schedule) were
            signed in by manual attestation, and their manifests name no model.
            <AsOf>{MANIFESTS_AS_OF}</AsOf>
          </p>
        </Reveal>
      </div>
    </div>
  );
}
