import type { Metadata } from "next";
import Link from "@/components/link";
import { ArrowRightIcon } from "@/components/icons";
import { Reveal } from "@/components/landing/reveal";
import { axiomAppHref } from "@/lib/urls";
import { surfaces, tierLabel, tierNote, type Tier } from "@/lib/verify-data";

export const metadata: Metadata = {
  title: "What's available — Axiom Foundation",
  description:
    "What you can use from the Axiom Foundation today, the status of each surface, and the capabilities in build and planned.",
  alternates: { canonical: "/available" },
};

/**
 * DRAFT FOR TEAM REVIEW.
 *
 * "Today" renders the same `surfaces` list /verify checks, with its
 * tiers and limits, so this page cannot claim more than /verify does.
 *
 * "In build" and "Planned" come from a recent deck's slide on what is
 * available, as of December 5, 2026. That slide also lists
 * "Run the rules" and "Verify the answer" as in build, while /verify
 * says the engine and the hosted API return determinations with a
 * citation trace today. Both rows are left out here until the team
 * settles which is right.
 */
const COMING_AS_OF = "December 5, 2026";

const IN_BUILD = [
  {
    name: "Scenario comparison",
    body: "See how a household's result changes across jurisdictions, dates or circumstances.",
  },
  {
    name: "Batch processing",
    body: "Run the rules across many households, or a whole caseload, at once.",
  },
  {
    name: "Simulate a change",
    body: "Trace how a change in the rules affects household outcomes.",
  },
];

const PLANNED = [
  {
    name: "Monitor change",
    body: "Get an alert when a law you depend on changes, with a signal on every rule that shows whether it is current.",
  },
  {
    name: "Estimate a range",
    body: "Get a range of likely answers when a household's facts are incomplete.",
  },
];

const TIER_ORDER: Tier[] = ["verified", "preview", "demo", "blocked"];

const BODY =
  "font-body text-[1rem] text-[var(--color-ink-secondary)] leading-relaxed";
const MONO_KICKER =
  "font-mono text-[0.68rem] tracking-[0.16em] uppercase text-[var(--color-ink-muted)]";
const LINK =
  "text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] no-underline";

function TierBadge({ tier }: { tier: Tier }) {
  return (
    <span className="inline-block rounded-full border border-[var(--color-rule-strong)] px-3 py-1 font-mono text-[0.65rem] tracking-[0.12em] uppercase text-[var(--color-ink-secondary)]">
      {tierLabel[tier]}
    </span>
  );
}

function ComingList({ items }: { items: { name: string; body: string }[] }) {
  return (
    <ul className="m-0 list-none space-y-5 p-0">
      {items.map((item) => (
        <li key={item.name} className="border-t border-[var(--color-rule)] pt-4">
          <h4 className="m-0 mb-1 font-body text-[1.05rem] font-medium text-[var(--color-ink)]">
            {item.name}
          </h4>
          <p className={`m-0 ${BODY}`}>{item.body}</p>
        </li>
      ))}
    </ul>
  );
}

export default function AvailablePage() {
  const usedTiers = TIER_ORDER.filter((t) => surfaces.some((s) => s.tier === t));

  return (
    <div className="home-deck deck-page relative z-1 pt-32 pb-24 px-8">
      <div className="max-w-[1080px] mx-auto">
        <Reveal className="mb-14 max-w-[760px]">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            What&apos;s available &middot; Status by surface
          </span>
          <h1 className="heading-page mb-6 mt-2">What you can use today</h1>
          <p className="font-body text-[1.2rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty">
            This page lists each way to use the rules and the status of each
            one. Every status below comes from the same list that our
            verification page tests, and each entry names its own limit.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <a href={axiomAppHref()} className="btn-primary">
              Open the Axiom app
              <ArrowRightIcon className="w-5 h-5" />
            </a>
            <Link href="/verify" className="btn-outline">
              Check each claim yourself
            </Link>
          </div>
        </Reveal>

        <section className="mb-20" aria-labelledby="available-status">
          <h2 id="available-status" className={`m-0 mb-4 font-normal ${MONO_KICKER}`}>
            What each status means
          </h2>
          <dl className="m-0 grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-3">
            {usedTiers.map((tier) => (
              <div key={tier}>
                <dt>
                  <TierBadge tier={tier} />
                </dt>
                <dd className="m-0 mt-2 font-body text-[0.95rem] text-[var(--color-ink-secondary)] leading-relaxed">
                  {tierNote[tier]}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="mb-24" aria-labelledby="available-today">
          <h2 id="available-today" className="heading-section mb-4">
            Today
          </h2>
          <p className={`mb-8 max-w-[760px] ${BODY}`}>
            The Axiom app is open to everyone, with no account. Use it to search
            the law, read a provision beside its encoding, and see what each
            rule depends on.
          </p>
          <ul className="m-0 grid list-none grid-cols-1 gap-6 p-0 md:grid-cols-2">
            {surfaces.map((surface) => (
              <Reveal as="li" key={surface.id} className="card-edition flex flex-col p-7">
                <div className="mb-4">
                  <TierBadge tier={surface.tier} />
                </div>
                <h3 className="m-0 mb-3 font-display text-[1.35rem] font-light leading-snug text-[var(--color-ink)]">
                  {surface.name}
                </h3>
                <p className={`m-0 mb-4 ${BODY}`}>{surface.claim}</p>
                <p className="m-0 mb-5 font-body text-[0.9rem] text-[var(--color-ink-secondary)] leading-relaxed">
                  <span className={MONO_KICKER}>Limit</span>
                  <br />
                  {surface.limit}
                </p>
                <Link
                  href="/verify#check"
                  className="cta-link mt-auto"
                >
                  How to check it &rarr;
                </Link>
              </Reveal>
            ))}
          </ul>
        </section>

        <section className="mb-24" aria-labelledby="available-coming">
          <h2 id="available-coming" className="heading-section mb-4">
            In build and planned
          </h2>
          <p className={`mb-8 max-w-[760px] ${BODY}`}>
            These capabilities are not available yet. We will move each one to
            the list above on the day you can use it.{" "}
            <Link href="/roadmap" className={LINK}>
              See the roadmap &rarr;
            </Link>
          </p>
          <div className="grid grid-cols-1 gap-10 md:grid-cols-2">
            <div>
              <h3 className={`m-0 mb-4 font-normal ${MONO_KICKER}`}>In build</h3>
              <ComingList items={IN_BUILD} />
            </div>
            <div>
              <h3 className={`m-0 mb-4 font-normal ${MONO_KICKER}`}>Planned</h3>
              <ComingList items={PLANNED} />
            </div>
          </div>
          <p className="mt-8 mb-0 font-body text-sm text-[var(--color-ink-secondary)]">
            Status as of {COMING_AS_OF}.
          </p>
        </section>

        <section className="flex flex-wrap items-center gap-4">
          <Link href="/work-with-us" className="btn-primary">
            Work with us
            <ArrowRightIcon className="w-5 h-5" />
          </Link>
          <Link href="/docs" className="btn-outline">
            Read the documentation
          </Link>
        </section>
      </div>
    </div>
  );
}
