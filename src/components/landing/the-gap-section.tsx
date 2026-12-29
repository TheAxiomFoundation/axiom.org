import { POLICYBENCH, PolicyBenchBoard, SnapAccuracyLine } from "./policybench-board";
import { Reveal, RevealGroup, RevealItem } from "./reveal";
import { RulesToday } from "./rules-today";

const LABEL =
  "gap-label font-mono text-[0.82rem] tracking-[0.18em] uppercase text-[var(--color-accent)]";
const HEADLINE =
  "gap-headline font-body text-[1.45rem] font-medium leading-tight text-[var(--color-ink)] text-balance";
const FIGURE =
  "gap-figure font-display text-[clamp(2.4rem,4.4vw,3.2rem)] font-light leading-none text-[var(--color-ink)]";
const BODY =
  "font-body text-[1.125rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty";

export function TheGapSection() {
  return (
    <section
      id="gap"
      className="relative z-1 pt-20 pb-18 px-8"
    >
      <div className="max-w-[1280px] mx-auto">
        <Reveal className="text-center mb-10">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            I &middot; The gap
          </span>
          <h2 className="heading-section mb-6 mt-2">
            Law for the digital era
          </h2>
        </Reveal>

        <Reveal
          delay={0.05}
          className="gap-lede max-w-[760px] mx-auto text-center font-body text-[1.2rem] text-[var(--color-ink-secondary)] leading-relaxed"
        >
          <p className="m-0 text-pretty">
            Governments write law as prose. To apply a rule, software needs
            it as code. Most teams write that code out of sight, one system
            at a time, and the people it affects can&apos;t check it.{" "}
            <span className="font-medium text-[var(--color-ink)]">
              The Axiom Foundation publishes rules as open code that anyone
              can run and check against the law.
            </span>
          </p>
        </Reveal>

        <Reveal className="gap-today-head mt-24 mb-10 max-w-[760px] mx-auto text-center">
          <h3 className="gap-today-title m-0 font-body text-[clamp(1.6rem,2.4vw,1.9rem)] leading-tight text-[var(--color-ink)]">
            The problem in benefits today
          </h3>
          <p className={`${BODY} mt-4 mb-0`}>
            A family can ask a government system, a screener, a benefits app
            or an AI model about the same benefit. Most of them work from
            their own version of the rules.
          </p>
        </Reveal>

        <RevealGroup
          className="gap-today max-w-[1180px] mx-auto grid gap-5 lg:grid-cols-2"
          staggerChildren={0.12}
          amount={0.1}
        >
          {/* Government systems, builders and AI: each with its own copy */}
          <RevealItem className="card-edition p-5 sm:p-8 lg:col-span-2">
            <h4 className={`${LABEL} m-0 mb-8`}>
              Government systems, builders and AI
            </h4>
            <div className="grid gap-x-14 gap-y-4 lg:grid-cols-[5fr_7fr] lg:items-start">
              <p className={`${HEADLINE} m-0`}>
                The same law, encoded again and again.
              </p>
              <p className={`${BODY} m-0`}>
                Many government systems run on legacy or vendor code that
                has limited documentation and is closed to outside use. Most
                screeners and benefits apps
                encode the same statutes again, state by state. An AI model
                answers from its own reading. None can run the
                government&apos;s own rules, so{" "}
                <span className="font-medium text-[var(--color-ink)]">
                  a family can hear different answers in different places.
                </span>
              </p>
            </div>
            <div className="mt-8">
              <RulesToday />
            </div>
          </RevealItem>

          {/* AI models */}
          <RevealItem className="card-edition p-5 sm:p-8 lg:col-span-2">
            <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[6fr_5fr] lg:items-end">
              <div>
                <h4 className={`${LABEL} m-0 mb-5`}>
                  A closer look at AI models
                </h4>
                <p className={`${HEADLINE} m-0`}>
                  AI is the new front door to benefits. It does well in
                  general and misses the specifics.
                </p>
                <p className={`${BODY} mt-4 mb-0`}>
                  <SnapAccuracyLine />
                </p>
              </div>
              <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
                <div>
                  <p className={`${FIGURE} m-0`}>
                    {Math.round(POLICYBENCH.topExact)}%
                  </p>
                  <p className={`${BODY} mt-3 mb-0`}>
                    is the top model's score on tax and benefit questions.
                  </p>
                </div>
                <div>
                  <p className={`${FIGURE} gap-figure-miss m-0`}>
                    {POLICYBENCH.within10Pct}%
                  </p>
                  <p className={`${BODY} mt-3 mb-0`}>
                    of SNAP benefits within 10% of the right amount, for
                    households that qualify, across all {POLICYBENCH.models} models.
                  </p>
                </div>
              </div>
            </div>
            <div className="mt-8">
              <PolicyBenchBoard />
            </div>
          </RevealItem>
        </RevealGroup>
      </div>
    </section>
  );
}
