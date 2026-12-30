import { JourneyLive, type JourneyCounts } from "./journey-live/journey-live";
import { Reveal } from "./reveal";

export function EncoderSection({ counts }: { counts?: JourneyCounts } = {}) {
  return (
    <>
    <section
      id="encoder"
      className="section-tint-cream relative z-1 pt-18 pb-6 px-8"
    >
      <div className="max-w-[1280px] mx-auto">
        <Reveal className="text-center">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            II &middot; How we solve it
          </span>
          <h2 className="heading-section mb-6 mt-2">
            We encode the law once, in the open
          </h2>
          {/*
            No human sign-off clause here. The pipeline has no human review
            gate — the gates are deterministic checks, oracle cross-checks
            where a comparison exists, and AI judges; naming a human approver
            would describe a step that does not exist. The heading claims no
            blanket "verified": CI waives validation, companion tests and
            proof checks for modules on rulespec-us's waiver list (1,940 on
            2026-10-02, holding 23,735 of 34,810 US rules).
          */}
          <p className="font-body text-lg text-[var(--color-ink-secondary)] max-w-[640px] mx-auto leading-relaxed">
            The Axiom Foundation turns a provision into code that names its
            source. Follow one section of the SNAP statute from the page to
            a result any system can run.
          </p>
        </Reveal>

      </div>
    </section>

    {/* The journey, full-bleed: a law book off the shelf (3D), then the
        encoding, the cited code, the graph, the registry and the systems
        that run on the rules as live components, scrubbed by scroll
        (journey-live). The last frame answers section I's picture: the
        same four kinds of tool, on one set of rules. */}
    <JourneyLive counts={counts} />
    </>
  );
}
