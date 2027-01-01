import type { Metadata } from "next";
import type { ReactNode } from "react";
import Image from "next/image";
import Link from "@/components/link";
import { ArrowRightIcon } from "@/components/icons";
import { CtaArrow } from "@/components/landing/cta-link";
import { POLICYBENCH } from "@/components/landing/policybench-board";
import { Reveal } from "@/components/landing/reveal";
import { surfaceIcons } from "@/components/surface-icons";
import { getRoles, roleFacts } from "@/lib/ashby";
import { UPDATES_URL } from "@/lib/launch";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Careers — Axiom Foundation",
    description:
      "Open roles at the Axiom Foundation in New York City, how we work and how we hire.",
  }),
};

// Copy on this page comes from the team's "Axiom JD: standard language" doc.
// Change it there first, so this page and the postings stay the same.

type Item = { title: string; text: React.ReactNode };

const LINK =
  "text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] underline underline-offset-[3px]";

const WHY_NOW: Item[] = [
  {
    title: "Rules as code became possible at scale",
    text: "AI collapsed the cost of turning statute into executable code, so rules as code can now cover whole tax and benefit systems.",
  },
  {
    title:
      "Governments need a better way to build and maintain their systems",
    text: "They face new cost constraints while replacing systems that have reached the end of their life, and they are asking for faster and more accurate ways to build those systems and keep them current.",
  },
  {
    title: "Consumer AI became a new front door to benefits",
    text: (
      <>
        People now ask AI assistants whether they qualify for help, and the
        models still have gaps. We measure them on{" "}
        <a href="https://policybench.org/" className={LINK}>
          PolicyBench
        </a>
        , PolicyEngine&apos;s public evaluation: across {POLICYBENCH.models} models in{" "}
        {POLICYBENCH.month}, AI systems came within 10% of the right SNAP
        benefit in {POLICYBENCH.within10Pct}% of cases among households that
        qualify. Executable rules give us a way to close that gap.
      </>
    ),
  },
];

/**
 * The year ahead, in the doc's words and its order. Each paragraph is held
 * sentence by sentence so the page can set a sentence as a step, a list or
 * a panel. Only the second paragraph's list of programs loses its commas
 * and its "and": the page shows each program as its own item.
 */
const YEAR_AHEAD = {
  pilot: {
    title: "A 12-month pilot with a state benefits agency",
    steps: [
      "We encode the state's SNAP rules and validate them against the agency's policy manuals, test cases and the rule logic in its current eligibility system.",
      "We classify every difference by cause, such as an ambiguous source, an encoding error or agency guidance that conflicts with the underlying law.",
      "By the end, the validated rules are published openly and the agency has a prototype for one of its priority use cases.",
    ],
  },
  programs: {
    title: "Thirteen core programs",
    lead: "We are first encoding the rules behind 13 programs:",
    programs: [
      "SNAP",
      "Medicaid",
      "CHIP",
      "unemployment insurance",
      "TANF",
      "SSI and state supplementary payments",
      "child care assistance",
      "Medicare",
      "WIC",
      "LIHEAP",
      "federal and state income tax",
    ],
    steps: [
      "We start with enough of each program's core provisions to assess baseline household eligibility and benefit amounts, which is what a screening tool needs.",
      "The full set of scoped source documents for each program follows.",
    ],
  },
  open: {
    title: "Open rules anyone can build on",
    lead: "As programs complete, we open them to the people and tools that need them, in two ways.",
    ways: [
      {
        icon: "api",
        text: "An API (application programming interface) lets other software, such as a benefits screener, a caseworker tool or a tax calculator, send a household's details to our rules and get the result back.",
      },
      {
        icon: "mcp",
        text: "MCP (the Model Context Protocol) is a common standard that lets AI assistants do the same, so an assistant can run the rules directly.",
      },
    ],
    close: "Every answer comes back with the citation to the law it came from.",
  },
};

const HOW_WE_WORK: Item[] = [
  {
    title: "We work in public",
    text: "Our rules, engine and encoder are open source, and we track our progress publicly. We say what we checked and what we didn't, and when we get something wrong, we correct it where people can see it. We protect private data and handle it only as the law and each data agreement allow.",
  },
  {
    title: "We work with AI in everything we do",
    text: "We're a small team, and we use AI across all of our work, from encoding the law to research, writing and operations. We decide what it works on and which checks it has to pass, and we answer for the result. You will be expected to use AI in your role and to check its work.",
  },
  {
    title: "Much of this hasn't been done before",
    text: "We're still finding out what new technology makes possible, and we work through open questions together to find the right answer.",
  },
  {
    title: "Plans change",
    text: "So do the policies we encode: a new law or regulation can reorder our priorities. We stay flexible so we can keep supporting our partners when that happens.",
  },
  {
    title: "We show results",
    text: "We have to show what our work achieves: results we can measure, direct impact for the people and agencies we work with, and evidence of what new technology and new ways of working make possible. This also matters to the grants and partners that support our work.",
  },
];

const BENEFITS: Item[] = [
  {
    title: "25% retirement contribution",
    text: (
      <>
        We put 25% of your salary into a 403(b), up to $49,500 in 2027 based on{" "}
        <a
          href="https://www.irs.gov/newsroom/401k-limit-increases-to-25500-for-2027-ira-limit-remains-7500"
          className={LINK}
        >
          IRS limits
        </a>
        . Contributions vest immediately, subject to plan terms.
      </>
    ),
  },
  {
    title: "Generous health benefits",
    text: "We're finalizing the plan and will share the details before you accept an offer.",
  },
  {
    title: "Generous leave",
    text: "This covers vacation, holidays, sick time, and parental and prenatal leave. We're finalizing the policies and will share the details before you accept an offer.",
  },
  {
    title: "Commuter benefits",
    text: "Pre-tax transit through payroll.",
  },
  {
    title: "Equipment and AI tools",
    text: "A laptop and paid access to the AI tools you use for work.",
  },
];

const HOW_WE_HIRE: Item[] = [
  {
    title: "Application",
    text: "You send one thing you've already made and a short video: two to three minutes on why this role, and the questions you have for us. People on our team watch the videos, and no software scores them.",
  },
  {
    title: "Depth conversation",
    text: "You spend 60 minutes with the person you'd report to.",
  },
  {
    title: "Work sample or exercise, for finalists",
    text: "We build it on our public repositories or a real artifact from the role. We tell you the time budget up front, and we don't ask for speculative work beyond it.",
  },
  {
    title: "Team conversation and references",
    text: "You present the work sample to the team, and then we speak with your references.",
  },
];

const AI_STAGES: Item[] = [
  {
    title: "Your application",
    text: "We encourage you to draft it yourself, and you are welcome to use AI to edit it. We want your experience and your judgment.",
  },
  {
    title: "Your video",
    text: "We encourage you to record it yourself, in your own words. Notes are fine, and you are welcome to sharpen them with AI. AI-generated voices or images are not allowed.",
  },
  {
    title: "The work sample or exercise",
    text: "Use whatever you'd really use, and tell us what you used and what you changed. How you supervise a model is part of what we're assessing.",
  },
  {
    title: "Live conversations",
    text: "We'll use an AI notetaker during interviews, and you're welcome to as well.",
  },
];

/* ── Icons. The line weight and tile of /work-with-us, one per section.
      All are decoration beside a text heading. ── */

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
  ...surfaceIcons,
  // two parties, one agreement
  pilot: (
    <svg {...ICON}>
      <circle cx="10" cy="10" r="4" />
      <circle cx="22" cy="10" r="4" />
      <path d="M3 26c0-4.5 3-7.5 7-7.5 2.4 0 4.5 1 6 2.8 1.5-1.8 3.6-2.8 6-2.8 4 0 7 3 7 7.5" />
    </svg>
  ),
  // the programs, one block each
  programs: (
    <svg {...ICON}>
      <rect x="5" y="5" width="9" height="9" rx="1.5" />
      <rect x="18" y="5" width="9" height="9" rx="1.5" />
      <rect x="5" y="18" width="9" height="9" rx="1.5" />
      <rect x="18" y="18" width="9" height="9" rx="1.5" />
    </svg>
  ),
  // an open door
  open: (
    <svg {...ICON}>
      <path d="M6 27V6.5A1.5 1.5 0 0 1 7.5 5H19v22" />
      <path d="M19 8l6 2v15l-6 2" />
      <path d="M4 27h24M15 16v2" />
    </svg>
  ),
  // a briefcase
  "open-roles": (
    <svg {...ICON}>
      <rect x="4" y="10" width="24" height="16" rx="2" />
      <path d="M12 10V7.5A1.5 1.5 0 0 1 13.5 6h5A1.5 1.5 0 0 1 20 7.5V10" />
      <path d="M4 17h24" />
    </svg>
  ),
  // a clock
  "why-now": (
    <svg {...ICON}>
      <circle cx="16" cy="16" r="11" />
      <path d="M16 9.5V16l4.5 3" />
    </svg>
  ),
  // a calendar
  "year-ahead": (
    <svg {...ICON}>
      <rect x="5" y="7" width="22" height="20" rx="2" />
      <path d="M5 13h22M11 4v6M21 4v6" />
      <path d="M10.5 18.5h3M18.5 18.5h3M10.5 22.5h3" />
    </svg>
  ),
  // three people, side by side
  "founding-team": (
    <svg {...ICON}>
      <circle cx="16" cy="9.5" r="3.6" />
      <path d="M9.5 26c0-3.9 2.9-7 6.5-7s6.5 3.1 6.5 7" />
      <circle cx="6.5" cy="13" r="2.6" />
      <path d="M2 24.5c0-2.9 2-5.2 4.5-5.2" />
      <circle cx="25.5" cy="13" r="2.6" />
      <path d="M30 24.5c0-2.9-2-5.2-4.5-5.2" />
    </svg>
  ),
  // people
  "how-we-work": (
    <svg {...ICON}>
      <circle cx="12" cy="11" r="4" />
      <path d="M4 26c0-4.4 3.6-8 8-8s8 3.6 8 8" />
      <path d="M21 7.5a4 4 0 0 1 0 7.4M23.5 18.6c2.7 1.3 4.5 4 4.5 7.4" />
    </svg>
  ),
  // a map pin
  "where-we-work": (
    <svg {...ICON}>
      <path d="M16 28s9-8.2 9-15a9 9 0 0 0-18 0c0 6.8 9 15 9 15Z" />
      <circle cx="16" cy="13" r="3.2" />
    </svg>
  ),
  // a wallet
  compensation: (
    <svg {...ICON}>
      <path d="M6 9h18a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a3 3 0 0 1-3-3V8a2 2 0 0 1 2-2h15" />
      <path d="M26 15h-5a2.5 2.5 0 0 0 0 5h5" />
    </svg>
  ),
  // an office building
  employment: (
    <svg {...ICON}>
      <rect x="7" y="5" width="18" height="22" rx="1.5" />
      <path d="M4 27h24" />
      <path d="M12 10h2M18 10h2M12 15h2M18 15h2M14 27v-6h4v6" />
    </svg>
  ),
  // a checklist
  "how-we-hire": (
    <svg {...ICON}>
      <rect x="6" y="5" width="20" height="23" rx="2" />
      <path d="M12 5V3.5h8V5" />
      <path d="m10.5 13 1.8 1.8 3-3.3M19 13.5h3M10.5 20.500l1.8 1.8 3-3.3M19 21h3" />
    </svg>
  ),
  // a large spark and a small one
  "ai-in-applications": (
    <svg {...ICON}>
      <path d="M14 5c.8 5.4 3.6 8.2 9 9-5.4.8-8.2 3.6-9 9-.8-5.4-3.6-8.2-9-9 5.4-.8 8.2-3.6 9-9Z" />
      <path d="M24.5 20.5c.3 2 1.4 3.1 3.5 3.5-2.1.4-3.2 1.5-3.5 3.5-.3-2-1.4-3.1-3.5-3.5 2.1-.4 3.2-1.5 3.5-3.5Z" />
    </svg>
  ),
  // scales
  "equal-opportunity": (
    <svg {...ICON}>
      <path d="M16 5v22M9 27h14M6 9h20" />
      <path d="m6 9-3.5 8a3.5 3.5 0 0 0 7 0L6 9ZM26 9l-3.5 8a3.5 3.5 0 0 0 7 0L26 9Z" />
    </svg>
  ),
  // a shield
  scams: (
    <svg {...ICON}>
      <path d="M16 4 6 8v7c0 6.5 4.2 10.9 10 13 5.8-2.1 10-6.5 10-13V8L16 4Z" />
      <path d="m11.5 16 3.2 3.2 5.8-6.2" />
    </svg>
  ),
};

function Icon({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return <span className={`wwu-icon wwu-icon--${size}`}>{icons[name]}</span>;
}

/** The sections the tiles under the opening jump to, in page order. */
const JUMPS = [
  { id: "open-roles", label: "Open roles" },
  { id: "why-now", label: "Why this work, now" },
  { id: "year-ahead", label: "The year ahead" },
  { id: "founding-team", label: "Founding team" },
  { id: "how-we-work", label: "How we work" },
  { id: "compensation", label: "Compensation and benefits" },
  { id: "how-we-hire", label: "How we hire" },
];

/**
 * One section of the page, in the look of /work-with-us: a large icon and
 * heading, then the content. `split` sets them side by side; without it the
 * content runs the full width under the heading, which suits a row of cards.
 */
function Band({
  id,
  label,
  tint = false,
  split = false,
  lead,
  children,
}: {
  id: string;
  label: string;
  tint?: boolean;
  split?: boolean;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      id={id}
      className={`wwu-band relative z-1${tint ? " wwu-band--tint" : ""}`}
    >
      <div className={`wwu-wrap ${split ? "wwu-grid" : "careers-stack"}`}>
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

/**
 * Who a new hire would join: the founders in one photo from the launch, the
 * line the About and Team pages open with, and a link to their bios. The
 * photo sits beside the text on a wide screen and between the heading and
 * the text on a phone.
 */
function FoundingTeam() {
  return (
    <section
      aria-labelledby="founding-team-heading"
      id="founding-team"
      className="wwu-band relative z-1"
    >
      <div className="wwu-wrap careers-team">
        <Reveal className="wwu-head careers-team-head">
          <Icon name="founding-team" size="lg" />
          <h2 id="founding-team-heading" className="heading-section wwu-title careers-title">
            Founding team
          </h2>
        </Reveal>
        <Reveal delay={0.06} className="careers-team-photo">
          <figure className="m-0">
            <Image
              src="/team/founding-team-launch.jpg"
              alt="The three founders stand side by side in front of gold balloons that spell Axiom."
              width={2000}
              height={1108}
              sizes="(max-width: 960px) 100vw, 560px"
            />
            <figcaption>
              From left: Max Ghenis, Ariel Kennan and Pavel Makarchuk at our
              launch in Brooklyn, July 2026. Photo by Martin Romero.
            </figcaption>
          </figure>
        </Reveal>
        <Reveal delay={0.06} className="careers-team-text">
          <p className="careers-prose m-0">
            We&apos;re Max Ghenis, Ariel Kennan and Pavel Makarchuk, the
            founding team of the Axiom Foundation. We&apos;ve spent years
            making policy rules computable, in government, in research and in
            open source.
          </p>
          <p className="careers-prose">
            We&apos;re based in New York City, and we launched the Axiom
            Foundation in July 2026. Now we&apos;re making our first hires,
            with initial funding in place and a{" "}
            <Link href="/roadmap" className={LINK}>
              roadmap for 2027
            </Link>
            .
          </p>
          <p className="careers-team-more">
            <Link href="/team" className="cta-link">
              Meet the team
              <CtaArrow />
            </Link>
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/** Sentences in the order they happen, numbered down a line. */
function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="careers-beats">
      {steps.map((step, i) => (
        <li key={step}>
          <span className="careers-beat-n" aria-hidden="true">
            {i + 1}
          </span>
          <p>{step}</p>
        </li>
      ))}
    </ol>
  );
}

/** One row of "The year ahead": its icon and title, then its parts. */
function AheadRow({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="careers-ahead-row">
      <div className="careers-ahead-head">
        <Icon name={icon} />
        <h3 className="careers-card-title careers-ahead-title">{title}</h3>
      </div>
      <div className="careers-ahead-body">{children}</div>
    </li>
  );
}

function YearAhead() {
  const { pilot, programs, open } = YEAR_AHEAD;
  return (
    <ul className="careers-ahead">
      <AheadRow icon="pilot" title={pilot.title}>
        <Steps steps={pilot.steps} />
      </AheadRow>
      <AheadRow icon="programs" title={programs.title}>
        <p className="careers-ahead-lead">{programs.lead}</p>
        <ul className="careers-programs">
          {programs.programs.map((program) => (
            <li key={program}>{program}</li>
          ))}
        </ul>
        <Steps steps={programs.steps} />
      </AheadRow>
      <AheadRow icon="open" title={open.title}>
        <p className="careers-ahead-lead">{open.lead}</p>
        <ul className="careers-ways">
          {open.ways.map((way) => (
            <li key={way.icon}>
              <Icon name={way.icon} />
              <p>{way.text}</p>
            </li>
          ))}
        </ul>
        <p className="careers-ahead-close">{open.close}</p>
      </AheadRow>
    </ul>
  );
}

/** A row of cards, one per item. */
function Cards({ items, columns = 3 }: { items: Item[]; columns?: 2 | 3 | 4 }) {
  return (
    <ul className={`careers-cards careers-cards--${columns}`}>
      {items.map((item) => (
        <li key={item.title} className="careers-card">
          <h3 className="careers-card-title">{item.title}</h3>
          <p className="careers-card-body">{item.text}</p>
        </li>
      ))}
    </ul>
  );
}

async function OpenRoles() {
  const roles = await getRoles();
  if (roles === null) {
    return (
      <p className="wwu-body m-0">
        We couldn&apos;t load our open roles just now. Please try again in a
        few minutes, or email{" "}
        <a href="mailto:hiring@axiom.org" className={LINK}>
          hiring@axiom.org
        </a>
        .
      </p>
    );
  }
  const listed = roles.filter((role) => role.listed);
  if (listed.length === 0) {
    return (
      <p className="wwu-body m-0">
        We don&apos;t have any open roles right now. We announce new ones in{" "}
        <a href={UPDATES_URL} className={LINK}>
          our newsletter
        </a>
        .
      </p>
    );
  }
  return (
    <ul className="careers-roles">
      {listed.map((role) => (
        <li key={role.id}>
          <Link href={`/careers/${role.slug}`} className="careers-role-card">
            <span>
              <h3 className="careers-role-title">{role.title}</h3>
              <span className="careers-role-facts">
                {roleFacts(role).join(" · ")}
              </span>
            </span>
            <CtaArrow />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function CareersPage() {
  return (
    <div className="home-deck careers-page">
      <section className="wwu-hero relative z-1">
        <div className="wwu-wrap">
          <Reveal>
            <span className="kicker mb-6 inline-flex">Careers</span>
            <h1 className="mb-8 max-w-[18ch] text-balance">
              We&apos;re bringing computable law to all.
            </h1>
          </Reveal>
          <Reveal delay={0.05} className="careers-open">
            <p className="wwu-lede careers-open-lede m-0">
              A family trying to figure out whether they can get help with
              groceries checks a benefits website, tries an app, calls a helpline
              and asks an AI assistant. They get answers that don&apos;t match.
              Each one runs its own copy of the rules, built and paid for
              separately and not always current. The rules that decide who gets
              food assistance, health coverage and tax credits are public law, but
              the code that applies them is private. The Axiom Foundation changes
              that.
            </p>
            <div className="careers-open-more">
              <p className="wwu-body m-0">
                We turn those rules into one open set of code that anyone can check
                and build on, with its rules tied to the law they come from.{" "}
                <Link href="/slides/encoder-walkthrough" className={LINK}>
                  How a statute gets encoded
                </Link>{" "}
                walks through it step by step. We&apos;re starting with US tax and
                benefits. Build it once, in public, and every caseworker, screener,
                app and AI model draws on the same rules, so the family gets the
                same right answer wherever they ask.
              </p>
              <p className="wwu-body">
                We release our engine and encoder open source and dedicate the
                encodings to the public domain. Our users can run them locally,
                via our API, or through AI systems by MCP.
              </p>
              <div className="wwu-actions">
                <a href="#open-roles" className="btn-primary">
                  See open roles
                  <ArrowRightIcon className="w-5 h-5" />
                </a>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.1}>
            <nav aria-label="On this page" className="careers-tiles">
              {JUMPS.map((jump) => (
                <a key={jump.id} href={`#${jump.id}`} className="wwu-tile careers-tile">
                  <Icon name={jump.id} />
                  <span className="careers-tile-title">{jump.label}</span>
                </a>
              ))}
            </nav>
          </Reveal>
        </div>
      </section>

      <Band id="open-roles" label="Open roles" tint split>
        <OpenRoles />
      </Band>

      <Band id="why-now" label="Why this work, now">
        <Cards items={WHY_NOW} />
        <p className="careers-pull">
          The next generation of public services will run on rules that are
          open, cited and executable. We&apos;re writing them now.
        </p>
      </Band>

      <Band
        id="year-ahead"
        label="The year ahead"
        tint
        lead={
          <p className="wwu-body">
            2027 is the year we build and prove our US tax and benefit roadmap.
          </p>
        }
      >
        <YearAhead />
      </Band>

      <FoundingTeam />

      <Band id="how-we-work" label="How we work" tint>
        <Cards items={HOW_WE_WORK} />
      </Band>

      <Band id="where-we-work" label="Location and working norms" split>
        <p className="careers-prose m-0">
          Our roles are based in New York City. We work together in person
          Monday to Thursday at our office in Manhattan. Core collaboration
          hours are 10am to 4pm Eastern.
        </p>
        <p className="careers-prose">
          We hire people who are in, or moving to, the New York area. We
          don&apos;t cover relocation costs.
        </p>
      </Band>

      <Band
        id="compensation"
        label="Compensation and benefits"
        tint
        lead={
          <p className="wwu-body">
            Each posting lists the salary range for the role. We benchmark pay
            to national nonprofit and technology comparables.
          </p>
        }
      >
        <Cards items={BENEFITS} />
      </Band>

      <Band id="employment" label="Employment structure" split>
        <p className="careers-prose m-0">
          The Axiom Foundation is a fiscally sponsored project of the PSL
          Foundation, which serves as employer of record pending our own
          incorporation. We plan to transfer employees to an independent
          501(c)(3) in 2027. Our roles are grant-funded, and each posting
          gives its anticipated start.
        </p>
      </Band>

      <Band id="how-we-hire" label="How we hire" tint split>
        <ol className="wwu-steps m-0 list-none p-0">
          {HOW_WE_HIRE.map((step, index) => (
            <li key={step.title}>
              <span className="wwu-step-n" aria-hidden>
                {index + 1}
              </span>
              <div>
                <h3 className="wwu-step-title careers-step-title m-0">{step.title}</h3>
                <p className="wwu-step-body">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <aside className="careers-ask" aria-labelledby="careers-ask-label">
          <div>
            <p id="careers-ask-label" className="careers-ask-label">
              <span className="careers-ask-dot" aria-hidden="true" />
              Questions?
            </p>
            <p className="careers-ask-line">
              Email us about a role or our hiring process.
            </p>
          </div>
          <a href="mailto:hiring@axiom.org" className="careers-ask-address">
            hiring@axiom.org
          </a>
        </aside>
      </Band>

      <Band
        id="ai-in-applications"
        label="AI in the application"
        lead={
          <p className="wwu-body">
            We use AI every day, and we expect you will too. Here&apos;s how to
            use it at each stage.
          </p>
        }
      >
        <Cards items={AI_STAGES} columns={4} />
      </Band>

      <Band
        id="equal-opportunity"
        label="Equal opportunity and accommodations"
        tint
        split
      >
        <p className="careers-prose m-0">
          The Axiom Foundation and our employer of record, the PSL Foundation,
          are equal opportunity employers. We don&apos;t discriminate on the
          basis of race, color, religion, creed, national origin, ancestry,
          sex, pregnancy, sexual orientation, gender identity or expression,
          age, disability, marital or partnership status, caregiver status,
          military or veteran status, genetic information, or any other
          characteristic protected by federal, New York State or New York City
          law.
        </p>
        <p className="careers-prose">
          We want people who have been on the other side of these systems.
          Lived experience of the programs we encode, including SNAP,
          Medicaid, tax credits and housing assistance, is useful here. It
          isn&apos;t a requirement, and we won&apos;t ask you to disclose it.
        </p>
        <p className="careers-prose">
          Consistent with the New York City Fair Chance Act, we consider
          qualified applicants with arrest or conviction records.
        </p>
        <p className="careers-prose">
          Need an accommodation at any stage? Tell us at{" "}
          <a href="mailto:hiring@axiom.org" className={LINK}>
            hiring@axiom.org
          </a>{" "}
          and we&apos;ll arrange it. Asking won&apos;t affect your
          application.
        </p>
      </Band>

      <Band id="scams" label="A note on scams" split>
        <p className="careers-prose m-0">
          Our recruiters write only from @axiom.org addresses. We&apos;ll
          never ask you for money, payment details or banking information at
          any point. If a message seems off, go to axiom.org/careers directly
          rather than clicking a link.
        </p>
      </Band>
    </div>
  );
}
