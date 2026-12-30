import { Reveal, RevealGroup, RevealItem } from "./reveal";

/** The live figures the homepage passes in (see stack-counts.tsx). Each is
 *  optional, so the section stays synchronous and renders without the
 *  corpus. */
type LayerCounts = {
  source?: React.ReactNode;
  encodings?: React.ReactNode;
  note?: React.ReactNode;
};

// The second layer's claims follow the wording the rule files support:
// a rule names its source, a date is there where the source gives one, and
// cross-checks cover some rules. Change them only from a new review.
const ENCODING_TRAITS = [
  { term: "Dated", detail: "effective dates where the source gives one" },
  { term: "Composable", detail: "reform a parameter without rewriting" },
  { term: "Cross-checked", detail: "for some rules, with gaps listed in public" },
];

const LABEL =
  "font-mono text-[0.82rem] tracking-[0.18em] uppercase text-[var(--color-accent)]";
const TITLE =
  "font-display text-[1.35rem] font-light tracking-[0.02em] text-[var(--color-ink)] mt-3 mb-0 leading-snug";
const BODY =
  "font-body text-[1.125rem] text-[var(--color-ink-secondary)] leading-relaxed mt-3 mb-0 text-pretty";

export function EncodedLawSection({ counts }: { counts?: LayerCounts } = {}) {
  return (
    <section
      id="encoded"
      className="section-dark relative z-1 py-32 px-8"
    >
      <div className="max-w-[1280px] mx-auto">
        <Reveal className="text-center mb-14">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            II &middot; What we publish
          </span>
          <h2 className="heading-section mb-0 mt-2">
            Two layers, both in the open
          </h2>
        </Reveal>

        <div className="home-layers max-w-[1080px] mx-auto grid items-center gap-x-16 gap-y-10 lg:grid-cols-[5fr_6fr]">
          {/* The picture: the source text on top, the encodings built
              from it beneath, as on /coverage. */}
          <Reveal>
            <div className="home-layers-visual" aria-hidden>
              <div className="home-layers-plane home-layers-plane-source">
                <span>01</span>
              </div>
              <div className="home-layers-plane home-layers-plane-encodings">
                <span>02</span>
              </div>
            </div>
          </Reveal>

          <div>
          <RevealGroup
            as="ul"
            className="m-0 p-0 list-none flex flex-col gap-10"
            staggerChildren={0.12}
          >
            <RevealItem as="li" className="home-layers-note">
              <span className={LABEL}>01 &middot; The source corpus</span>
              <h3 className={TITLE}>The primary text, gathered and addressable</h3>
              {counts?.source}
              <p className={BODY}>
                We gather statutes, regulations, agency guidance and state law
                from official sources. Each provision has its own address, so
                anyone can fetch it and cite it.
              </p>
            </RevealItem>

            <RevealItem as="li" className="home-layers-note">
              <span className={LABEL}>02 &middot; Encodings</span>
              <h3 className={TITLE}>Encoded so anyone can compute them</h3>
              {counts?.encodings}
              <p className={BODY}>
                We turn the same rules into executable formulas, and every
                rule names its source.
              </p>
              <dl className="mt-4 mb-0 grid gap-x-4 gap-y-1.5 sm:grid-cols-[auto_1fr] font-body text-[1.05rem] leading-snug">
                {ENCODING_TRAITS.map((trait) => (
                  <div key={trait.term} className="contents">
                    <dt className="font-medium text-[var(--color-ink)]">
                      {trait.term}
                    </dt>
                    <dd className="m-0 mb-2 sm:mb-0 text-[var(--color-ink-secondary)]">
                      {trait.detail}
                    </dd>
                  </div>
                ))}
              </dl>
            </RevealItem>
          </RevealGroup>
          {counts?.note}
          </div>
        </div>
      </div>
    </section>
  );
}
