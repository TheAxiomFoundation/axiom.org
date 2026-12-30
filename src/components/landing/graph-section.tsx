import { ArrowRightIcon } from "@/components/icons";
import { CtaArrow } from "./cta-link";
import { DemoThumb } from "./demo-thumb";
import { Reveal } from "./reveal";

// The provision the encoder story follows, opened as a graph in the app.
const GRAPH_PATH = "/app?compose=us:statutes/7/2017/a";
const GRAPH_LIVE = `https://axiom.org${GRAPH_PATH}`;

/**
 * § IV. An invitation into the app's graph: the rule graph of 7 USC
 * § 2017(a), live on a desktop and as a poster elsewhere (DemoThumb), with
 * the way in beside it. The picture is the link's decoration; the link's
 * own words say where it goes.
 */
export function GraphSection() {
  return (
    <section id="graph" className="section-dark relative z-1 py-20 px-8">
      <div className="max-w-[1280px] mx-auto grid items-center gap-x-16 gap-y-12 lg:grid-cols-[5fr_7fr]">
        <Reveal>
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            IV &middot; The graph
          </span>
          <h2 className="heading-section mb-6 mt-2">See a law as a graph</h2>
          <p className="font-body text-[1.125rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty">
            Open an encoded provision in the Axiom app to see its rules as a
            graph. The app connects each rule to the rules it depends on, so
            you can follow an answer back to the law behind it.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-5">
            <a href={GRAPH_PATH} className="btn-primary">
              Explore the SNAP allotment graph
              <ArrowRightIcon className="w-5 h-5" />
            </a>
            <a href="/app" className="cta-link">
              Start from the map of jurisdictions
              <CtaArrow />
            </a>
          </div>
        </Reveal>

        <Reveal delay={0.05}>
          <a
            href={GRAPH_PATH}
            className="graph-frame block no-underline"
            aria-label="axiom.org/app · 7 USC § 2017(a): open this rule graph in the Axiom app"
          >
            <span className="graph-frame-bar" aria-hidden>
              <i />
              <i />
              <i />
              <span>axiom.org/app · 7 USC § 2017(a)</span>
            </span>
            <DemoThumb
              src={GRAPH_LIVE}
              poster="/demo-posters/graph.png"
              title="The rule graph of 7 USC § 2017(a) in the Axiom app"
            />
          </a>
        </Reveal>
      </div>
    </section>
  );
}
