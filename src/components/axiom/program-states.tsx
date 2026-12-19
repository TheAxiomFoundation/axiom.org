import styles from "./tier-projections.module.css";
import { paceLabel } from "./tier-projections";
import { bundleHref } from "@/lib/axiom/program-bundles";
import { neededPace, type StateRow, type StatesProjection } from "@/lib/axiom/program-states";
import { PACE_WEEKS } from "@/lib/axiom/tier-projections";

const number = (value: number) => value.toLocaleString("en-US");
const plural = (n: number, word: string) => `${number(n)} ${word}${n === 1 ? "" : "s"}`;
const day = (at: number | string) =>
  new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/** The projection in one sentence: the trailing pace, in provisions and in states. */
export function paceLine(projection: StatesProjection): string {
  if (projection.pace == null) return "Pace not known";
  const states =
    projection.statesPerWeek == null
      ? ""
      : `, about ${paceLabel(projection.statesPerWeek)} ${projection.statesPerWeek === 1 ? "state" : "states"} a week`;
  return `${paceLabel(projection.pace)} state provisions landed per week over the last ${PACE_WEEKS} weeks${states}`;
}

function Row({ row }: { row: StateRow }) {
  const comparison = row.comparison;
  const matched =
    comparison && comparison.households > 0 && Number.isFinite(comparison.households_matching)
      ? `${Math.floor((comparison.households_matching / comparison.households) * 100)}% of households match`
      : "Report";
  const dated = comparison?.generated_at && Number.isFinite(Date.parse(comparison.generated_at)) ? day(comparison.generated_at) : null;
  return (
    <tr>
      <th scope="row">
        <a href={bundleHref(row.id)}>{row.label}</a>
      </th>
      <td>
        {row.documents === 0 ? (
          <span className={styles.none}>None listed</span>
        ) : (
          <>
            <strong>{number(row.documents)}</strong> · {number(row.provisions)} provisions
            <span className={styles.sub}>
              {row.held === row.documents ? "all in the corpus" : `${number(row.held)} in the corpus`}
            </span>
          </>
        )}
      </td>
      <td>
        {row.documents > 0 && (
          <span className={row.whole === row.documents ? styles.active : undefined}>
            {number(row.whole)} of {number(row.documents)}
          </span>
        )}
      </td>
      <td>
        {row.provisions > 0 && (
          <>
            <strong>{number(row.landed)}</strong> landed · {number(row.refused)} refused · {number(row.notTried)} not tried
            {row.other > 0 && <span className={styles.sub}>{number(row.other)} deferred or in work</span>}
          </>
        )}
      </td>
      <td>{row.pace == null ? <span className={styles.none}>—</span> : paceLabel(row.pace)}</td>
      <td>
        {comparison ? (
          <>
            {comparison.report_url?.startsWith("https://") ? (
              <a href={comparison.report_url} target="_blank" rel="noreferrer">
                {matched}
              </a>
            ) : (
              matched
            )}
            {dated && <span className={styles.sub}>{dated}</span>}
          </>
        ) : (
          <span className={styles.none}>None</span>
        )}
      </td>
      <td className={row.finished ? styles.active : styles.none}>{row.finished ? "Finished" : "Open"}</td>
    </tr>
  );
}

/**
 * One program by state: what each state needs, what landed, and whether it is
 * finished; then the pace now and the pace a target date needs.
 */
export function ProgramStates({
  projection,
  title,
  target,
  keep = {},
  referenceMs,
}: {
  projection: StatesProjection | null;
  /** The program's name, as its bundles title it. */
  title: string;
  /** The owner's target date (from the address), or null. */
  target: number | null;
  /** The address's other choices (the grid's program and count), which setting a date keeps. */
  keep?: Record<string, string>;
  referenceMs: number;
}) {
  if (!projection?.rows.length) return null;
  const needed = target == null ? null : neededPace(projection, target, referenceMs);
  return (
    <section className={styles.card} aria-labelledby="ops-program-states">
      <h2 id="ops-program-states" className={styles.heading}>
        {title} by state
      </h2>
      <div className={styles.projection}>
        <p>
          <strong>
            {number(projection.finished)} of {plural(projection.rows.length, "state")} finished.
          </strong>{" "}
          {plural(projection.open, "state")} open with {number(projection.left)} provisions left;{" "}
          {plural(projection.noText, "state")} with a document the corpus does not hold. {paceLine(projection)}.
        </p>
        <form method="get" action="/ops" className={styles.target}>
          <input type="hidden" name="tab" value="programs" />
          {Object.entries(keep).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label>
            Target date
            <input
              type="date"
              name="target"
              defaultValue={target == null ? undefined : new Date(target).toISOString().slice(0, 10)}
            />
          </label>
          <button type="submit">Set</button>
          {needed && (
            <output>
              Needs {paceLabel(needed.provisions)} provisions a week ({paceLabel(needed.states)} states a week) for{" "}
              {number(Math.ceil(needed.weeks))} weeks
              {projection.pace ? `: ${paceLabel(needed.provisions / projection.pace)} times the pace now` : ""}
            </output>
          )}
        </form>
      </div>
      <div className={styles.scroll}>
        <table className={styles.table} aria-labelledby="ops-program-states">
          <thead>
            <tr>
              <th scope="col">State</th>
              <th scope="col">Documents needed</th>
              <th scope="col">Whole</th>
              <th scope="col">Provisions</th>
              <th scope="col">Landed per week · last {PACE_WEEKS} weeks</th>
              <th scope="col">Comparison</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody className={styles.flat}>
            {projection.rows.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
