import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "@/components/link";
import { ArrowRightIcon } from "@/components/icons";
import { CtaArrow } from "@/components/landing/cta-link";
import { POLICYBENCH, SnapAccuracyLine } from "@/components/landing/policybench-board";
import { Reveal } from "@/components/landing/reveal";
import { surfaceIcons } from "@/components/surface-icons";
import {
  AI_DEVELOPERS,
  BUILDERS,
  GOVERNMENT,
  LEDE,
  RESEARCH,
  CONTACT_PATH,
  SUPPORT,
} from "@/components/work-with-us/content";
import { surfaces, tierLabel } from "@/lib/verify-data";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Work with us — Axiom Foundation",
    description:
      "How governments, builders, AI developers, researchers and funders work with the Axiom Foundation to put open, cited rules to work.",
  }),
  alternates: { canonical: "/work-with-us" },
};

/* ── Icons. One line weight, drawn for this page: an audience each, and
      the three ways to build. All are decoration beside a text label. ── */

const ICON = {
  viewBox: "0 0 32 32",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const icons: Record<string, ReactNode> = {
  // a public building: pediment, columns, steps
  governments: (
    <svg {...ICON}>
      <path d="M4 12 16 5l12 7H4Z" />
      <path d="M8 15v9M13.3 15v9M18.7 15v9M24 15v9" />
      <path d="M5 27h22" />
    </svg>
  ),
  // blocks stacked into a product
  builders: (
    <svg {...ICON}>
      <rect x="5" y="17" width="10" height="10" rx="1.5" />
      <rect x="17" y="17" width="10" height="10" rx="1.5" />
      <rect x="11" y="5" width="10" height="10" rx="1.5" />
    </svg>
  ),
  // a model: a large spark and a small one
  "ai-developers": (
    <svg {...ICON}>
      <path d="M14 5c.8 5.4 3.6 8.2 9 9-5.4.8-8.2 3.6-9 9-.8-5.4-3.6-8.2-9-9 5.4-.8 8.2-3.6 9-9Z" />
      <path d="M24.5 20.5c.3 2 1.4 3.1 3.5 3.5-2.1.4-3.2 1.5-3.5 3.5-.3-2-1.4-3.1-3.5-3.5 2.1-.4 3.2-1.5 3.5-3.5Z" />
    </svg>
  ),
  // analysis: bars and a trend line
  research: (
    <svg {...ICON}>
      <path d="M5 27h22" />
      <path d="M9 27v-7M16 27V16M23 27v-9" />
      <path d="m6 13 6-4 5 3 9-7" />
    </svg>
  ),
  // support: a heart
  support: (
    <svg {...ICON}>
      <path d="M16 27S5 20.5 5 12.5A6 6 0 0 1 16 9.2 6 6 0 0 1 27 12.5C27 20.5 16 27 16 27Z" />
    </svg>
  ),
  ...surfaceIcons,
};

function Icon({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`wwu-icon wwu-icon--${size}`}>{icons[name]}</span>;
}

const tierOf = (id: string) => {
  const surface = surfaces.find((s) => s.id === id);
  return surface ? tierLabel[surface.tier] : null;
};

const TRACKS = [GOVERNMENT, BUILDERS, AI_DEVELOPERS, RESEARCH, SUPPORT];

function Cta({ label }: { label: string }) {
  return (
    <Link href={CONTACT_PATH} className="btn-primary">
      {label}
      <ArrowRightIcon className="w-5 h-5" />
    </Link>
  );
}

/** An audience's icon, label, headline and opening lines. */
function Head({
  track,
  children,
}: {
  track: { id: string; kicker: string; title: string; intro: string };
  children?: ReactNode;
}) {
  return (
    <Reveal className="wwu-head">
      <Icon name={track.id} size="lg" />
      <p className="wwu-for m-0">{track.kicker}</p>
      <h2 className="heading-section wwu-title">{track.title}</h2>
      <p className="wwu-body">{track.intro}</p>
      {children}
    </Reveal>
  );
}

export default function WorkWithUsPage() {
  return (
    // .home-deck gives the page the homepage's look (globals.css).
    <div className="home-deck">
      <section className="wwu-hero relative z-1">
        <div className="wwu-wrap">
          <Reveal>
            <span className="kicker mb-6 inline-flex">
              <span className="kicker-mark">&sect;</span>
              Work with us
            </span>
            <h1 className="m-0">Put the rules to work</h1>
            <p className="wwu-lede">{LEDE}</p>
          </Reveal>
          <nav aria-label="Who we work with" className="wwu-tiles">
            {TRACKS.map((track) => (
              <a key={track.id} href={`#${track.id}`} className="wwu-tile">
                <Icon name={track.id} />
                <span className="wwu-for">{track.kicker}</span>
                <span className="wwu-tile-title">{track.title}</span>
              </a>
            ))}
          </nav>
        </div>
      </section>

      <section id={GOVERNMENT.id} className="wwu-band wwu-band--tint relative z-1">
        <div className="wwu-wrap wwu-grid">
          <Head track={GOVERNMENT}>
            <div className="wwu-actions">
              <Cta label={GOVERNMENT.cta} />
              <Link href="/roadmap" className="btn-outline">
                See the roadmap
              </Link>
            </div>
          </Head>
          <Reveal delay={0.06}>
            <h3 className="wwu-sub">{GOVERNMENT.stagesLabel}</h3>
            <ol className="wwu-steps">
              {GOVERNMENT.stages.map((stage) => (
                <li key={stage.n}>
                  <span className="wwu-step-n" aria-hidden="true">
                    {stage.n}
                  </span>
                  <div>
                    <h4 className="wwu-step-title">{stage.title}</h4>
                    <p className="wwu-step-body">{stage.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="wwu-note">
              {GOVERNMENT.status}{" "}
              <Link href={GOVERNMENT.statusHref} className="wwu-inline-link">
                {GOVERNMENT.statusLink}
              </Link>
            </p>
            <p className="wwu-aside">{GOVERNMENT.also}</p>
          </Reveal>
        </div>
      </section>

      <section id={BUILDERS.id} className="wwu-band relative z-1">
        <div className="wwu-wrap wwu-grid">
          <Head track={BUILDERS}>
            <div className="wwu-actions">
              <Cta label={BUILDERS.cta} />
              <Link href="/roadmap#available" className="btn-outline">
                See what you can use today
              </Link>
            </div>
          </Head>
          <Reveal delay={0.06}>
            <h3 className="wwu-sub">{BUILDERS.optionsLabel}</h3>
            <ul className="wwu-options">
              {BUILDERS.options.map((option) => {
                const status = tierOf(option.surface);
                const external = option.href.startsWith("http");
                return (
                  <li key={option.surface} className="wwu-option">
                    <Icon name={option.surface} />
                    <div className="min-w-0">
                      <div className="wwu-option-head">
                        <h4 className="wwu-step-title">{option.title}</h4>
                        {status && <span className="rs-status">{status}</span>}
                      </div>
                      <p className="wwu-step-body">{option.body}</p>
                      {external ? (
                        <a href={option.href} target="_blank" rel="noopener noreferrer" className="cta-link mt-3">
                          {option.link}
                          <CtaArrow />
                        </a>
                      ) : (
                        <Link href={option.href} className="cta-link mt-3">
                          {option.link}
                          <CtaArrow />
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Reveal>
        </div>
      </section>

      <section id={AI_DEVELOPERS.id} className="wwu-band wwu-band--tint relative z-1">
        <div className="wwu-wrap wwu-grid">
          <Head track={AI_DEVELOPERS}>
            <p className="wwu-body wwu-goal">{AI_DEVELOPERS.goal}</p>
            <div className="wwu-actions">
              <Cta label={AI_DEVELOPERS.cta} />
            </div>
          </Head>
          <Reveal delay={0.06} className="wwu-panel">
            <h3 className="wwu-sub">How AI models do today</h3>
            <p className="wwu-panel-line">
              <SnapAccuracyLine />
            </p>
            <p className="wwu-source">
              {POLICYBENCH.source}, snapshot of {POLICYBENCH.date}.{" "}
              <a href={POLICYBENCH.href} target="_blank" rel="noopener noreferrer" className="wwu-inline-link">
                See every model on policybench.org
              </a>
            </p>
          </Reveal>
        </div>
      </section>

      <section id={RESEARCH.id} className="wwu-band relative z-1">
        <div className="wwu-wrap wwu-grid">
          <Head track={RESEARCH}>
            <div className="wwu-actions">
              <Cta label={RESEARCH.cta} />
              <Link href="/validation" className="btn-outline">
                See how we validate
              </Link>
            </div>
          </Head>
          <Reveal delay={0.06}>
            <Link href={RESEARCH.demo.href} className="wwu-demo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={RESEARCH.demo.poster} alt="" loading="lazy" decoding="async" />
              <span className="wwu-demo-cap">
                <span className="cta-link">
                  Demo: {RESEARCH.demo.title}
                  <CtaArrow />
                </span>
              </span>
            </Link>
          </Reveal>
        </div>
      </section>

      <section id={SUPPORT.id} className="wwu-band wwu-join relative z-1">
        <div className="wwu-wrap">
          <Reveal className="wwu-join-inner">
            <div>
              <Icon name={SUPPORT.id} size="lg" />
              <p className="wwu-for m-0">{SUPPORT.kicker}</p>
              <h2 className="heading-section wwu-title">{SUPPORT.title}</h2>
            </div>
            <div className="wwu-join-words">
              <p className="wwu-join-lead">{SUPPORT.lead}</p>
              <p className="wwu-body">{SUPPORT.body}</p>
              <div className="wwu-actions">
                <Cta label={SUPPORT.cta} />
              </div>
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}
