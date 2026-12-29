import Link from "@/components/link";
import {
  AI_DEVELOPERS,
  BUILDERS,
  CONTACT_EMAIL,
  CONTACT_PATH,
  GOVERNMENT,
  SUPPORT,
} from "@/components/work-with-us/content";
import { CtaArrow } from "./cta-link";
import { Reveal, RevealGroup, RevealItem } from "./reveal";

/**
 * The coda: one card for each audience. Its button opens the audience's
 * section of /work-with-us, and the link beside it opens the contact form.
 * The kickers come from that page's content, so the two agree. So do the
 * contact links' words, but for the first: that page's label runs to two
 * lines in a card a quarter of the page wide.
 */
const GOV = {
  track: GOVERNMENT,
  cta: "Talk about your program",
  title: "Start with one program",
  body: "An agency can begin with a scoping study or a short prototype. Legislative staff, advocates and legal aid offices can tell us which rules they need encoded.",
  more: "How we work with governments",
};

const OTHERS = [
  {
    track: BUILDERS,
    title: "Build on the open rules",
    body: "Run the published rules in your product. Tell us which program and jurisdiction you need next.",
    more: "What builders can use",
  },
  {
    track: AI_DEVELOPERS,
    title: "Answer from cited rules",
    body: "Use the rules as cited ground truth and test where your models fail.",
    more: "A source of truth for AI",
  },
  {
    track: SUPPORT,
    title: "Support the work",
    body: "If you care about economic security, public interest technology or trustworthy AI, there is a place for you in this work. We are seeking funding and in\u2011kind support.",
    more: "How to join us",
    // This card's own: /work-with-us keeps "Join us" on its button.
    contact: "Get in touch",
  },
];

export function FoundationSection() {
  return (
    <section
      id="foundation"
      className="section-tint-cream section-mark relative z-1 pt-18 pb-20 px-8"
    >
      <div className="max-w-[1280px] mx-auto">
        <Reveal className="text-center mb-12">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            Coda &middot; Work with us
          </span>
          <h2 className="heading-section m-0 mt-2">Put the rules to work</h2>
        </Reveal>

        <RevealGroup
          className="grid gap-5 md:grid-cols-3"
          staggerChildren={0.08}
        >
          {/* Governments: the width of the row, with the first pilot as a
              highlight inside the card. */}
          <RevealItem className="coda-card coda-card--wide card-edition p-6 sm:p-8">
            <div className="coda-wide">
              <div className="coda-wide-main">
                <p className="coda-for m-0">{GOV.track.kicker}</p>
                <h3 className="coda-title m-0">{GOV.title}</h3>
                <p className="mt-3 mb-6 max-w-[34rem] font-body text-[1.1rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty">
                  {GOV.body}
                </p>
                <div className="coda-wide-actions mt-auto">
                  <Link href={`/work-with-us#${GOV.track.id}`} className="btn-primary coda-cta">
                    {GOV.more}
                  </Link>
                  <Link href={CONTACT_PATH} className="cta-link">
                    {GOV.cta}
                    <CtaArrow />
                  </Link>
                </div>
              </div>
              <div className="coda-pilot">
                <p className="coda-pilot-label">First pilot</p>
                <p className="coda-pilot-text">{GOVERNMENT.status}</p>
                <Link href={GOVERNMENT.statusHref} className="cta-link">
                  {GOVERNMENT.statusLink}
                  <CtaArrow />
                </Link>
              </div>
            </div>
          </RevealItem>

          {OTHERS.map(({ track, title, body, more, contact }) => (
            <RevealItem key={track.id} className="coda-card card-edition flex flex-col p-6 sm:p-7">
              <p className="coda-for m-0">{track.kicker}</p>
              <h3 className="coda-title m-0">{title}</h3>
              <p className="mt-3 mb-6 font-body text-[1.05rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty">
                {body}
              </p>
              <Link href={`/work-with-us#${track.id}`} className="btn-primary coda-cta mt-auto">
                {more}
              </Link>
              <Link href={CONTACT_PATH} className="cta-link mt-5">
                {contact ?? track.cta}
                <CtaArrow />
              </Link>
            </RevealItem>
          ))}
        </RevealGroup>

        <Reveal className="mt-10 flex flex-wrap items-center justify-center gap-x-10 gap-y-4 text-center">
          <Link href="/careers" className="cta-link">
            We&apos;re hiring: see the open roles
            <CtaArrow />
          </Link>
          <a href={`mailto:${CONTACT_EMAIL}`} className="cta-link">
            Anything else: {CONTACT_EMAIL}
            <CtaArrow />
          </a>
        </Reveal>
      </div>
    </section>
  );
}
