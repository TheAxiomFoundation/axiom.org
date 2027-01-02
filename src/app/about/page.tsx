import Image from "next/image";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "@/components/link";
import { ArrowRightIcon } from "@/components/icons";
import { CtaArrow } from "@/components/landing/cta-link";
import { USERS } from "@/components/landing/journey-live/layout";
import { Reveal } from "@/components/landing/reveal";
import { UPDATES_URL } from "@/lib/launch";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "About — Axiom Foundation",
    description:
      "The Axiom Foundation publishes open, machine-readable encodings of the world's rules, starting with tax and benefit policy — cited, time-aware, and executable.",
  }),
};

const BUILD: {
  id: string;
  title: string;
  desc: string;
  href: string | null;
  link?: string;
}[] = [
  {
    id: "app",
    title: "The Axiom App",
    desc: "Explore the law: fetch and cite source documents, inspect the RuleSpec encodings that make them executable, and trace the logic through the computation graph. Every rule names its source; rule versions carry effective dates where the source gives one.",
    href: "/axiom",
    link: "Open the Axiom app",
  },
  {
    id: "rulespec",
    title: "RuleSpec",
    desc: "The open format for encoding statutes and regulations as executable, cited rules.",
    href: "/docs",
    link: "Read the docs",
  },
  {
    id: "encoder",
    title: "The Encoder",
    // `axiom-encode encode` takes one citation and drafts that provision's
    // encoding from its full text (cli.py run_model_eval(citations=[...]);
    // harness/evals.py resolve_corpus_source_unit). A signed apply manifest is
    // what it records; see src/components/landing/encoder-section.tsx.
    desc: "An AI-assisted pipeline that reads a cited provision of source law, drafts its encoding, and leaves a signed manifest naming the source citation for each encoding it applies.",
    // Held back for now — the /encoder page link returns later.
    href: null,
  },
  {
    id: "validation",
    title: "Validation",
    desc: "The open-source harness that runs test cases through our encodings and another calculator or dataset, and publishes the results.",
    href: "/validation",
    link: "See how we validate",
  },
];

// Four of the gallery's demos, the same four the homepage's story links to.
// The label, title and line of each are its card's in the gallery
// (axiom-demo-shell data.js, as of December 29, 2026), but for the workflow
// checker's line; the posters are in
// public/demo-posters (scripts/capture-demo-posters.mjs).
const DEMOS = [
  {
    id: "chatbot",
    kicker: "Chatbot",
    title: "Ask about benefits and taxes",
    desc: "An OpenAI model with tool access to the Axiom rules engine, for US benefit and tax estimates.",
  },
  {
    id: "workflow",
    kicker: "Workflow checker",
    title: "Check a workflow",
    // Ours: the gallery's card names Colorado alone, and the demo checks
    // either state, each against the source the demo itself names.
    desc: "SNAP processing rules for Colorado (10 CCR 2506-1) or New York (OTDA SNAP Source Book §4), mapped to RuleSpec.",
  },
  {
    id: "snap",
    kicker: "Benefits cliff explorer",
    title: "Explore benefits cliffs",
    desc: "Reform New York SNAP parameters and watch cliffs and marginal rates shift live.",
  },
  {
    id: "microsim",
    kicker: "Microsim",
    title: "Simulate household impacts",
    desc: "Run federal and state reforms on data that represents the US population, and see what they change.",
  },
];

// Names, titles and portraits as on /team, which holds each person's bio.
const TEAM = [
  { name: "Max Ghenis", title: "Chief Executive Officer and Founder", image: "/team/max-ghenis.jpg" },
  { name: "Ariel Kennan", title: "President", image: "/team/ariel-kennan.jpg" },
  { name: "Pavel Makarchuk", title: "Director of Product", image: "/team/pavel-makarchuk.webp" },
];

// The licenses as /privacy states them.
const ORGANIZED = [
  { label: "Fiscal sponsor", value: "PSL Foundation" },
  { label: "Encodings", value: "CC0 1.0" },
  { label: "Software", value: "MIT License" },
];

const JUMPS = [
  { id: "why", label: "Why", title: "The same law, encoded again and again" },
  { id: "what-we-build", label: "What we build", title: "Four open parts, and demos on top" },
  { id: "team", label: "Who we are", title: "A founding team that is hiring" },
  { id: "organized", label: "How we're organized", title: "A sponsored project with public code" },
];

/* ── Icons, in /work-with-us's line weight. All are decoration beside a
      text label. ── */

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
  // one page of law, copied twice
  why: (
    <svg {...ICON}>
      <path d="M5 5h10l4 4v9H5Z" />
      <path d="M8.5 11h6M8.5 14.5h6" />
      <path d="M13 22v5h14V13h-4" />
      <path d="M17 22.5h6" />
    </svg>
  ),
  // parts fitted together
  "what-we-build": (
    <svg {...ICON}>
      <rect x="5" y="5" width="9.5" height="9.5" rx="1.5" />
      <rect x="17.5" y="5" width="9.5" height="9.5" rx="1.5" />
      <rect x="5" y="17.5" width="9.5" height="9.5" rx="1.5" />
      <rect x="17.5" y="17.5" width="9.5" height="9.5" rx="1.5" />
    </svg>
  ),
  // people
  team: (
    <svg {...ICON}>
      <circle cx="11.5" cy="11" r="4.5" />
      <path d="M3.5 27c0-4.7 3.6-8 8-8s8 3.3 8 8" />
      <path d="M21 7a4.5 4.5 0 0 1 0 8.5M24 19.6c2.7 1.2 4.5 3.9 4.5 7.4" />
    </svg>
  ),
  // a public building, as for governments on /work-with-us
  organized: (
    <svg {...ICON}>
      <path d="M4 12 16 5l12 7H4Z" />
      <path d="M8 15v9M13.3 15v9M18.7 15v9M24 15v9" />
      <path d="M5 27h22" />
    </svg>
  ),
  // an envelope
  contact: (
    <svg {...ICON}>
      <rect x="4.5" y="7.5" width="23" height="17" rx="2" />
      <path d="m5.5 9.5 10.5 8 10.5-8" />
    </svg>
  ),
  // a window with a search field
  app: (
    <svg {...ICON}>
      <rect x="4.5" y="6" width="23" height="20" rx="2" />
      <path d="M4.5 11.5h23" />
      <circle cx="14.5" cy="18" r="3" />
      <path d="m17 20.5 3 3" />
    </svg>
  ),
  // a page of code
  rulespec: (
    <svg {...ICON}>
      <path d="M8 4.5h11l5 5v18H8Z" />
      <path d="M19 4.5v5h5" />
      <path d="m14 15.5-2.5 3 2.5 3M18 15.5l2.5 3-2.5 3" />
    </svg>
  ),
  // a draft: a large spark and a small one, as for AI on /work-with-us
  encoder: (
    <svg {...ICON}>
      <path d="M14 5c.8 5.4 3.6 8.2 9 9-5.4.8-8.2 3.6-9 9-.8-5.4-3.6-8.2-9-9 5.4-.8 8.2-3.6 9-9Z" />
      <path d="M24.5 20.5c.3 2 1.4 3.1 3.5 3.5-2.1.4-3.2 1.5-3.5 3.5-.3-2-1.4-3.1-3.5-3.5 2.1-.4 3.2-1.5 3.5-3.5Z" />
    </svg>
  ),
  // a checked list
  validation: (
    <svg {...ICON}>
      <rect x="6" y="5" width="20" height="22" rx="2" />
      <path d="m10.5 12 2 2 3.5-3.5M10.5 20l2 2 3.5-3.5M19.5 12.5h3M19.5 20.5h3" />
    </svg>
  ),
};

function Icon({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`wwu-icon wwu-icon--${size}`}>{icons[name]}</span>;
}

/** A small page: lines of prose, or lines of code when `code` is set. */
function Sheet({ code = false }: { code?: boolean }) {
  return (
    <span className={`about-sheet${code ? " about-sheet--code" : ""}`}>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

const SYSTEMS = USERS.map((user) => user.who);

/**
 * Today and with open rules, one over the other. The words in the picture
 * are real text, so a screen reader reads it as two short lists.
 */
function Compare() {
  return (
    <div className="about-compare">
      <section className="about-compare-panel" aria-labelledby="about-today">
        <h3 id="about-today" className="about-compare-label">
          Today
        </h3>
        <ul className="about-systems">
          {SYSTEMS.map((name, i) => (
            <li key={name} className={`about-system about-system--own about-system--${i}`}>
              <span className="about-system-name">{name}</span>
              <Sheet code />
            </li>
          ))}
        </ul>
        <p className="about-compare-result">Each has its own copy of the rules</p>
      </section>
      <section
        className="about-compare-panel about-compare-panel--open"
        aria-labelledby="about-open"
      >
        <h3 id="about-open" className="about-compare-label">
          With open rules
        </h3>
        <p className="about-shared">
          <Sheet code />
          <span>One set of encoded, cited rules</span>
        </p>
        <span className="about-compare-stem" aria-hidden="true" />
        <ul className="about-systems">
          {SYSTEMS.map((name) => (
            <li key={name} className="about-system">
              <span className="about-system-name">{name}</span>
              <Sheet code />
            </li>
          ))}
        </ul>
        <p className="about-compare-result">Each runs the same rules</p>
      </section>
    </div>
  );
}

export default function AboutPage() {
  return (
    // .home-deck gives the page the homepage's look (globals.css).
    <div className="home-deck about-page">
      <section className="wwu-hero relative z-1">
        <div className="wwu-wrap">
          <Reveal>
            <span className="kicker mb-6 inline-flex">
              <span className="kicker-mark">&sect;</span>
              About the Axiom Foundation
            </span>
            <h1 className="m-0">Computable law for all</h1>
            <p className="wwu-lede about-mission">
              The Axiom Foundation publishes open, machine-readable encodings of
              the world&apos;s rules, starting with tax and benefit policy
              &mdash; statutes, regulations, and policy rules turned into cited,
              time-aware, executable code that anyone can run, audit, or reform.
            </p>
            <div className="wwu-actions">
              <Link href="/work-with-us" className="btn-primary">
                Work with us
                <ArrowRightIcon className="w-5 h-5" />
              </Link>
              <Link href="/roadmap" className="btn-outline">
                See the roadmap
              </Link>
            </div>
          </Reveal>
          <nav aria-label="On this page" className="wwu-tiles about-tiles">
            {JUMPS.map((jump) => (
              <a key={jump.id} href={`#${jump.id}`} className="wwu-tile">
                <Icon name={jump.id} />
                <span className="wwu-for">{jump.label}</span>
                <span className="wwu-tile-title">{jump.title}</span>
              </a>
            ))}
          </nav>
        </div>
      </section>

      <section id="why" className="wwu-band wwu-band--tint relative z-1">
        <div className="wwu-wrap wwu-grid about-grid--center">
          <Reveal className="wwu-head">
            <Icon name="why" size="lg" />
            <p className="wwu-for m-0">Why</p>
            <h2 className="heading-section wwu-title">
              The same law, encoded again and again
            </h2>
            <p className="wwu-body">
              Governments write law as prose. To apply a rule, software needs it
              as code. Most teams write that code out of sight, one system at a
              time, and the people it affects can&apos;t check it.
            </p>
            <p className="wwu-body wwu-goal">
              The Axiom Foundation publishes rules as open code that anyone can
              run and check against the law.
            </p>
          </Reveal>
          <Reveal delay={0.06}>
            <Compare />
          </Reveal>
        </div>
      </section>

      <section id="what-we-build" className="wwu-band relative z-1">
        <div className="wwu-wrap">
          <Reveal className="about-head">
            <div>
              <Icon name="what-we-build" size="lg" />
              <h2 className="heading-section wwu-title">What we build</h2>
            </div>
            <Link href="/roadmap" className="btn-outline">
              View the roadmap
            </Link>
          </Reveal>
          <ul className="about-build">
            {BUILD.map((part) => (
              <li key={part.id} className="about-part">
                <Icon name={part.id} />
                <div className="min-w-0">
                  <h3 className="about-part-title">{part.title}</h3>
                  <p className="wwu-step-body">{part.desc}</p>
                  {part.href && (
                    <Link href={part.href} className="cta-link mt-3">
                      {part.link}
                      <CtaArrow />
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {/* Four demos from the gallery, each opening on its own demo. */}
          <Reveal className="about-running">
            <h3 className="about-running-title">See it running</h3>
            <p className="wwu-body">
              We also build demonstrations on top of this layer &mdash;
              previews of what open, computable law makes possible. The layer
              underneath is the product.
            </p>
            <ul className="about-demos">
              {DEMOS.map((demo) => (
                <li key={demo.id}>
                  <Link href={`/demos?d=${demo.id}`} className="about-demo">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/demo-posters/${demo.id}.png`}
                      alt=""
                      width={720}
                      height={405}
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="about-demo-words">
                      <span className="about-demo-kicker">{demo.kicker}</span>
                      <span className="about-demo-title">{demo.title}</span>
                      <span className="about-demo-desc">{demo.desc}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Link href="/demos" className="cta-link mt-6">
              Open the demo gallery
              <CtaArrow />
            </Link>
          </Reveal>
        </div>
      </section>

      <section id="team" className="wwu-band wwu-band--tint relative z-1">
        <div className="wwu-wrap wwu-grid">
          <Reveal className="wwu-head">
            <Icon name="team" size="lg" />
            <p className="wwu-for m-0">Who we are</p>
            <h2 className="heading-section wwu-title">Founding team</h2>
            <p className="wwu-body">
              We&apos;re the founding team of the Axiom Foundation &mdash; and
              we&apos;ve spent years making policy rules computable, in
              government, in research, and in open source.
            </p>
            <div className="wwu-actions">
              <Link href="/team" className="btn-outline">
                Meet the team
              </Link>
            </div>
          </Reveal>
          <Reveal delay={0.06}>
            <ul className="about-people">
              {TEAM.map((person) => (
                <li key={person.name} className="about-person">
                  <Image
                    src={person.image}
                    alt=""
                    width={84}
                    height={84}
                    className="about-person-photo"
                  />
                  <div className="min-w-0">
                    <h3 className="about-part-title">{person.name}</h3>
                    <p className="about-person-title">{person.title}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="about-hiring">
              <div>
                <p className="about-hiring-label">
                  <span className="about-hiring-dot" aria-hidden="true" />
                  We&apos;re hiring
                </p>
                <p className="about-hiring-line">
                  Our New York City-based founding team is making its first
                  hires.
                </p>
              </div>
              <Link href="/careers" className="btn-primary">
                See open roles
                <ArrowRightIcon className="w-5 h-5" />
              </Link>
            </div>
          </Reveal>
        </div>
      </section>

      {/*
        Public: every rulespec-* repo, axiom-corpus, axiom-encode,
        axiom-rules-engine and axiom-oracles. Not all of the code is public
        (axiom-api, the hosted runtime, is private), so this names what is.
      */}
      <section id="organized" className="wwu-band relative z-1">
        <div className="wwu-wrap wwu-grid">
          <Reveal className="wwu-head">
            <Icon name="organized" size="lg" />
            <h2 className="heading-section wwu-title">How we&apos;re organized</h2>
            <p className="wwu-body">
              The Axiom Foundation is a fiscally sponsored project of the{" "}
              <a
                href="https://psl-foundation.org"
                target="_blank"
                rel="noopener noreferrer"
                className="wwu-inline-link"
              >
                PSL Foundation
              </a>
              , which also sponsors PolicyEngine. Max Ghenis is CEO of both
              Axiom and PolicyEngine, which he co-founded.
            </p>
            <p className="wwu-body about-organized-more">
              Our encodings and source corpus are public, and so is the code
              for the encoder, the rules engine and the comparison harness.
            </p>
            <a
              href="https://github.com/TheAxiomFoundation"
              target="_blank"
              rel="noopener noreferrer"
              className="cta-link mt-6"
            >
              Browse the code on GitHub
              <CtaArrow />
            </a>
          </Reveal>
          <Reveal delay={0.06}>
            <dl className="about-facts">
              {ORGANIZED.map((fact) => (
                <div key={fact.label} className="about-fact">
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          </Reveal>
        </div>
      </section>

      <section id="contact" className="wwu-band wwu-join relative z-1">
        <div className="wwu-wrap">
          <Reveal className="wwu-join-inner">
            <div>
              <Icon name="contact" size="lg" />
              <h2 className="heading-section wwu-title">Get in touch</h2>
            </div>
            <div className="wwu-join-words">
              <p className="wwu-join-lead">
                Partnerships, contributions, funding, press &mdash; or just a
                question about open, computable law.
              </p>
              <div className="wwu-actions">
                <a href="mailto:hello@axiom.org" className="btn-primary">
                  hello@axiom.org
                </a>
                <Link href="/work-with-us" className="btn-outline about-join-outline">
                  Work with us
                </Link>
                <a
                  href={UPDATES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-outline about-join-outline"
                >
                  Get updates
                </a>
              </div>
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}
