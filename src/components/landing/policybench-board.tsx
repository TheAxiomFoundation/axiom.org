import snapshot from "@/data/policybench-snapshot.json";
import { CtaArrow } from "./cta-link";

/**
 * The top of PolicyBench's board, redrawn at reading size for the
 * homepage's section I. Every number comes from the dated snapshot that
 * `bun scripts/snapshot-policybench.mjs` writes; nothing here is live.
 *
 * Two measures sit side by side for each model. The first is the score
 * PolicyBench ranks by. The second is narrower: SNAP amounts for the
 * households whose reference amount is above $0.
 */

const TOP = 5;

// Maker name in the snapshot → file in public/provider-marks. A maker with
// no file (Thinking Machines has none in the icon set) shows its name only.
const MARKS: Record<string, string> = {
  Alibaba: "alibaba",
  Amazon: "aws",
  Anthropic: "anthropic",
  DeepSeek: "deepseek",
  Google: "google",
  Meta: "meta",
  MiniMax: "minimax",
  "Moonshot AI": "moonshot",
  OpenAI: "openai",
  xAI: "xai",
  "Z.ai": "zai",
};

export const POLICYBENCH = {
  href: snapshot.source.href,
  source: snapshot.source.name,
  date: new Date(`${snapshot.snapshotDate}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }),
  models: snapshot.counts.models,
  households: snapshot.counts.households,
  outputs: snapshot.counts.outputs,
  topExact: snapshot.models[0].exact,
  topModel: snapshot.models[0].label,
  qualifying: snapshot.snap.qualifyingHouseholds,
  within10Pct: Math.round((100 * snapshot.snap.within10) / snapshot.snap.answers),
  saidZeroPct: Math.round((100 * snapshot.snap.saidZero) / snapshot.snap.answers),
  month: new Date(`${snapshot.snapshotDate}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }),
  /** The next ten above the share of SNAP amounts within 10%: 38.1% reads "under 40%". */
  snapUnderPct:
    10 * (Math.floor((10 * snapshot.snap.within10) / snapshot.snap.answers) + 1),
};

/**
 * The one-line reading of the snapshot, shared by the homepage and
 * /work-with-us. The pages say "correctly" and leave the tolerance out,
 * at Ariel's direction (December 29, 2026): the snapshot counts a SNAP
 * amount within 10% of PolicyBench's reference amount. That is the looser
 * of the two ways to score an amount, and an exact-match count can only
 * be lower, so "under" holds for both.
 */
export function SnapAccuracyLine() {
  return (
    <>
      Across {POLICYBENCH.models} models in {POLICYBENCH.month}, AI systems
      calculated SNAP benefits correctly in under {POLICYBENCH.snapUnderPct}%
      of cases among qualifying households. Executable rules give us a way to
      close that gap.
    </>
  );
}

function Bar({ pct, tone }: { pct: number; tone: "general" | "specific" }) {
  return (
    <span className="pb-track" aria-hidden>
      <span className={`pb-fill pb-fill-${tone}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

export function PolicyBenchBoard() {
  const rows = snapshot.models.slice(0, TOP);
  return (
    <div className="pb-board">
      <table className="pb-table">
        <caption className="sr-only">
          The {TOP} highest-scoring of {POLICYBENCH.models} AI models on PolicyBench,
          snapshot of {POLICYBENCH.date}: each model&apos;s exact-match score over
          every output, and how many SNAP benefits it calculated correctly for the{" "}
          {POLICYBENCH.qualifying} households that qualify.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="pb-rank">
              <span className="sr-only">Rank</span>
            </th>
            <th scope="col">Model</th>
            <th scope="col">
              <span className="pb-key pb-key-general" aria-hidden />
              In general
              <span className="pb-sub">
                exact-match score, all {POLICYBENCH.outputs} outputs
              </span>
            </th>
            <th scope="col">
              <span className="pb-key pb-key-specific" aria-hidden />
              On one specific
              <span className="pb-sub">
                SNAP benefit calculated correctly, {POLICYBENCH.qualifying} households that qualify
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((model, i) => (
            <tr key={model.id}>
              <td className="pb-rank">{i + 1}</td>
              <th scope="row" className="pb-model">
                <span className="pb-model-line">
                  {model.maker && MARKS[model.maker] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      className="pb-mark"
                      src={`/provider-marks/${MARKS[model.maker]}.svg`}
                      alt=""
                      width={22}
                      height={22}
                      loading="lazy"
                    />
                  )}
                  <span className="pb-name">
                    <span className="pb-label">{model.label}</span>
                    <span className="pb-maker">{model.maker}</span>
                  </span>
                </span>
              </th>
              <td>
                <span className="pb-measure">
                  <Bar pct={model.exact} tone="general" />
                  <span className="pb-value">{model.exact.toFixed(1)}%</span>
                </span>
              </td>
              <td>
                <span className="pb-measure">
                  <Bar
                    pct={(100 * model.snap.within10) / model.snap.answers}
                    tone="specific"
                  />
                  <span className="pb-value">
                    {model.snap.within10} of {model.snap.answers}
                  </span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="pb-foot">
        Top {TOP} of {POLICYBENCH.models} by exact-match score. PolicyBench,
        snapshot of {POLICYBENCH.date}.{" "}
        <a
          href={POLICYBENCH.href}
          target="_blank"
          rel="noopener noreferrer"
          className="cta-link"
        >
          See all {POLICYBENCH.models} on policybench.org
          <CtaArrow />
        </a>
      </p>
    </div>
  );
}
