import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "@/components/link";
import { ArrowRightIcon } from "@/components/icons";
import { CtaArrow } from "@/components/landing/cta-link";
import { Reveal } from "@/components/landing/reveal";
import { DECK_ICON, surfaceIcons } from "@/components/surface-icons";
import { BUILDERS, CONTACT_PATH } from "@/components/work-with-us/content";
import { UPDATES_URL } from "@/lib/launch";
import { axiomAppHref } from "@/lib/urls";
import { surfaces, tierLabel, tierNote, type Tier } from "@/lib/verify-data";
import {
  COMING,
  COMING_AS_OF,
  PROGRAMS,
  RELEASE_LEVELS,
  SURFACE_MILESTONES,
  YEARS,
} from "@/components/roadmap/roadmap-content";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Roadmap — Axiom Foundation",
    description:
      "What the Axiom Foundation plans to release for US tax and benefit programs through 2029, what you can use today, and what is in build and planned.",
  }),
  alternates: { canonical: "/roadmap" },
};

const icons: Record<string, ReactNode> = {
  // the programs, one block each
  programs: (
    <svg {...DECK_ICON}>
      <rect x="5" y="5" width="9" height="9" rx="1.5" />
      <rect x="18" y="5" width="9" height="9" rx="1.5" />
      <rect x="5" y="18" width="9" height="9" rx="1.5" />
      <rect x="18" y="18" width="9" height="9" rx="1.5" />
    </svg>
  ),
  // usable now
  available: (
    <svg {...DECK_ICON}>
      <circle cx="16" cy="16" r="11" />
      <path d="m11 16.5 3.5 3.5 6.5-7.5" />
    </svg>
  ),
  // not yet
  coming: (
    <svg {...DECK_ICON}>
      <circle cx="16" cy="16" r="11" />
      <path d="M16 9.5V16l4.5 3" />
    </svg>
  ),
  ...surfaceIcons,
};

// The statuses in the order /verify ranks them.
const TIER_ORDER: Tier[] = ["verified", "preview", "demo", "blocked"];

function Icon({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`wwu-icon wwu-icon--${size}`}>{icons[name]}</span>;
}

const tierOf = (id: string) => {
  const surface = surfaces.find((s) => s.id === id);
  return surface ? tierLabel[surface.tier] : null;
};

// One document of the deck's picture: a page with a folded corner and six
// lines of text. Twelve of them sit in two rows of six.
const DOC_LINES = [28, 24, 28, 18, 26, 22];

/** Our recent decks' picture of a release: twelve documents, each
 *  drawn full where it is encoded and dashed where it is not yet. */
function DocSet({ docs, label }: { docs: boolean[]; label: string }) {
  return (
    <svg className="rm-docset" viewBox="0 0 322 124" role="img" aria-label={label}>
      {docs.map((done, i) => {
        const x = 1 + 56 * (i % 6);
        const y = 1 + 70 * Math.floor(i / 6);
        return (
          <g key={i} className={done ? "rm-doc rm-doc--done" : "rm-doc"}>
            <path className="rm-doc-page" d={`M${x} ${y}h30l10 10v42h-40z`} />
            <path className="rm-doc-fold" d={`M${x + 30} ${y}v10h10`} />
            {DOC_LINES.map((w, k) => (
              <line key={k} x1={x + 6} x2={x + 6 + w} y1={y + 17 + 5.6 * k} y2={y + 17 + 5.6 * k} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function Band({
  id,
  label,
  tint = false,
  lead,
  children,
}: {
  id: string;
  label: string;
  tint?: boolean;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className={`wwu-band relative z-1${tint ? " wwu-band--tint" : ""}`}
    >
      <div className="wwu-wrap careers-stack">
        <Reveal className="wwu-head">
          <Icon name={id} size="lg" />
          <h2 id={`${id}-heading`} className="heading-section wwu-title careers-title">
            {label}
          </h2>
          {lead}
        </Reveal>
        <Reveal delay={0.06}>{children}</Reveal>
      </div>
    </section>
  );
}

export default function RoadmapPage() {
  const usedTiers = TIER_ORDER.filter((tier) => surfaces.some((s) => s.tier === tier));
  // The three ways to build lead the band; the rest of /verify's list follows.
  const featured = new Set<string>(BUILDERS.options.map((option) => option.surface));
  const otherSurfaces = surfaces.filter((surface) => !featured.has(surface.id));

  return (
    <div className="home-deck rm-page">
      <section className="wwu-hero relative z-1" aria-labelledby="roadmap-heading">
        <div className="wwu-wrap">
          <Reveal>
            <span className="kicker mb-6 inline-flex">Roadmap</span>
            <h1 id="roadmap-heading" className="mb-0 max-w-[24ch] text-balance">
              Building the rules infrastructure for US economic security
            </h1>
          </Reveal>

          <ol className="rm-years">
            {YEARS.map((y, i) => (
              <Reveal as="li" key={y.year} delay={0.05 * i} className="rm-year">
                <h2 className="rm-year-head">
                  <span className="rm-year-num">{y.year}</span>
                  <span className="rm-year-theme">{y.title}</span>
                </h2>
                <div>
                  <p className="rm-goal">{y.goal}</p>
                  {y.goalNote && <p className="rm-goal-note">{y.goalNote}</p>}
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <Band
        id="programs"
        label="The core 13 US economic security programs"
        tint
        lead={
          <p className="wwu-body">
            We plan to release them in the order shown. Please{" "}
            <Link href={CONTACT_PATH} className="wwu-inline-link">
              get in touch
            </Link>{" "}
            if there&apos;s another program you would like to see on this list.
          </p>
        }
      >
        <ol className="rm-programs">
          {PROGRAMS.map((program, i) => (
            <li key={program}>
              <span className="rm-program-n" aria-hidden="true">
                {i + 1}
              </span>
              {program}
            </li>
          ))}
        </ol>

        <h3 className="rm-sub">Each program is released twice</h3>
        <ul className="rm-cards rm-cards--2">
          {RELEASE_LEVELS.map((level) => (
            <li key={level.title} className="rm-card rm-release">
              <p className="rm-card-kicker">{level.kicker}</p>
              <h4 className="rm-card-title">{level.title}</h4>
              <p className="rm-card-body">{level.body}</p>
              <DocSet docs={level.docs} label={level.picture} />
            </li>
          ))}
        </ul>
        <p className="rm-docset-key" aria-hidden="true">
          <span>
            <i className="rm-docset-swatch rm-docset-swatch--done" />
            Encoded
          </span>
          <span>
            <i className="rm-docset-swatch" />
            Not yet
          </span>
        </p>
      </Band>

      {/* /available redirects to this band. Every status in it comes from
          the `surfaces` list /verify checks, so this page cannot give a
          surface a status /verify does not. The three ways to build on the
          rules lead; the rest of that list follows with each one's limit. */}
      <Band
        id="available"
        label="What you can use today"
        lead={
          <>
            <p className="wwu-body">
              The Axiom app is open to everyone, with no account. Use it to
              search the law, read a provision beside its encoding, and see
              what each rule depends on.
            </p>
            <div className="wwu-actions">
              <a href={axiomAppHref()} className="btn-primary">
                Open the Axiom app
                <ArrowRightIcon className="w-5 h-5" />
              </a>
              <Link href="/verify" className="btn-outline">
                Check each claim yourself
              </Link>
            </div>
          </>
        }
      >
        <h3 className="rm-sub rm-sub--first">Three ways to use the rules</h3>
        <ul className="rm-cards rm-cards--3">
          {BUILDERS.options.map((option) => {
            const status = tierOf(option.surface);
            const external = option.href.startsWith("http");
            const surface = option.surface as keyof typeof SURFACE_MILESTONES;
            return (
              <li key={option.surface} className="rm-card rm-surface">
                <Icon name={option.surface} />
                <h4 className="rm-card-title">{option.title}</h4>
                <p className="rm-card-body">{option.body}</p>
                <dl className="rm-when">
                  {status && (
                    <div>
                      <dt>Today</dt>
                      <dd>
                        <span className="rs-status">{status}</span>
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>In 2027</dt>
                    <dd>{SURFACE_MILESTONES[surface]}</dd>
                  </div>
                </dl>
                {external ? (
                  <a href={option.href} target="_blank" rel="noopener noreferrer" className="cta-link">
                    {option.link}
                    <CtaArrow />
                  </a>
                ) : (
                  <Link href={option.href} className="cta-link">
                    {option.link}
                    <CtaArrow />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>

        <h3 className="rm-sub">Also available today</h3>
        <ul className="rm-status">
          {otherSurfaces.map((surface) => (
            <li key={surface.id}>
              <div>
                <h4 className="rm-status-name">{surface.name}</h4>
                <span className="rs-status">{tierLabel[surface.tier]}</span>
              </div>
              <div>
                <p className="rm-status-claim">{surface.claim}</p>
                <p className="rm-status-limit">
                  <span className="rm-status-label">Limit</span>
                  {surface.limit}
                </p>
              </div>
            </li>
          ))}
        </ul>

        <h3 className="rm-sub">What each status means</h3>
        <dl className="rm-tiers">
          {usedTiers.map((tier) => (
            <div key={tier}>
              <dt>
                <span className="rs-status">{tierLabel[tier]}</span>
              </dt>
              <dd>{tierNote[tier]}</dd>
            </div>
          ))}
        </dl>
        <p className="rm-asof">
          Every status here comes from the list our{" "}
          <Link href="/verify" className="wwu-inline-link">
            verification page
          </Link>{" "}
          tests. That page gives the command to check each one.
        </p>
      </Band>

      <Band
        id="coming"
        label="In build and planned"
        tint
        lead={
          <p className="wwu-body">
            These capabilities are not available yet. We will move each one to
            the list above on the day you can use it.
          </p>
        }
      >
        <ul className="rm-cards rm-cards--2">
          {COMING.map((group) => (
            <li key={group.kicker} className="rm-card">
              <h3 className="rm-card-kicker">{group.kicker}</h3>
              <ul className="rm-coming">
                {group.items.map((item) => (
                  <li key={item.name}>
                    <h4 className="rm-coming-name">{item.name}</h4>
                    <p className="rm-coming-body">{item.body}</p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p className="rm-asof">Status as of {COMING_AS_OF}.</p>
      </Band>

      <section className="wwu-band relative z-1" aria-label="Next steps">
        <div className="wwu-wrap">
          <div className="wwu-actions m-0">
            <Link href="/work-with-us" className="btn-primary">
              Work with us
              <ArrowRightIcon className="w-5 h-5" />
            </Link>
            <Link href="/docs" className="btn-outline">
              Read the documentation
            </Link>
            <a href={UPDATES_URL} target="_blank" rel="noopener noreferrer" className="btn-outline">
              Get updates
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
