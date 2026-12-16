import styles from "./snap-states.module.css";
import { ageLabel } from "@/lib/axiom/encoding-pipeline";
import { JURISDICTIONS_SEED } from "@/lib/axiom/jurisdictions-seed";
import { bundleHref, bundlesTabHref } from "@/lib/axiom/program-bundles";
import {
  KIND_LABELS,
  LONG_PACE_WEEKS,
  PACE_WEEKS,
  type SnapProjection,
  type SnapStateRow,
} from "@/lib/axiom/snap-states";

const number = (value: number) => Math.round(value).toLocaleString("en-US");
/** A rate: whole above ten, one decimal below, two below one. */
const rate = (value: number) =>
  value >= 10 ? number(value) : value.toLocaleString("en-US", { maximumFractionDigits: value >= 1 ? 1 : 2 });

const NEW_YORK = "America/New_York";
const dayFormat = new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, month: "short", day: "numeric" });
const monthFormat = new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, month: "short", year: "numeric" });
const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, month: "short", day: "numeric", year: "numeric" });
/** A calendar date (YYYY-MM-DD) reads the same in every zone. */
const calendarFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

const stateName = (jurisdiction: string) =>
  JURISDICTIONS_SEED.find((j) => j.slug === jurisdiction)?.label ?? jurisdiction.replace(/^us-/, "").toUpperCase();

/** "589 units in 6 manual documents", one line per kind. */
function Documents({ row }: { row: SnapStateRow }) {
  if (row.documents === 0) return <span className={styles.none}>None listed</span>;
  return (
    <>
      {row.kinds.map((k) => (
        <span key={k.kind} className={styles.line}>
          {number(k.units)} in {number(k.documents)} {KIND_LABELS[k.kind][k.documents === 1 ? 0 : 1]}
        </span>
      ))}
    </>
  );
}

function Comparison({ row }: { row: SnapStateRow }) {
  const parity = row.parity;
  if (!parity) return <span className={styles.none}>None</span>;
  return (
    <a href={parity.report_url} target="_blank" rel="noreferrer">
      {number(parity.households_matching)} of {number(parity.households)} households match
      {parity.generated_at ? ` (${monthFormat.format(new Date(parity.generated_at))})` : ""}
    </a>
  );
}

const yesNo = (value: boolean) => (
  <span className={value ? styles.yes : styles.no}>{value ? "Yes" : "No"}</span>
);

function Projection({ projection, target }: { projection: SnapProjection; target: string | null }) {
  const recent = projection.weeks.slice(-PACE_WEEKS);
  const targeted = projection.target;
  return (
    <table className={styles.projection} aria-label="SNAP states: pace and projection">
      <tbody>
        <tr>
          <th scope="row">Landed a week</th>
          <td>
            <strong>{rate(projection.pace)} units</strong>, last {PACE_WEEKS} weeks (
            {recent.map((w) => `${number(w.landings)} to ${dayFormat.format(new Date(w.ending))}`).join(", ")});{" "}
            {rate(projection.longPace)} over {LONG_PACE_WEEKS} weeks
          </td>
        </tr>
        <tr>
          <th scope="row">Left</th>
          <td>
            {number(projection.statesLeft)} states, {number(projection.remaining)} units ({number(projection.unitsPerState)} a
            state)
          </td>
        </tr>
        <tr>
          <th scope="row">At this pace</th>
          <td>
            {projection.statesPerWeek != null && projection.finish ? (
              <>
                <strong>{rate(projection.statesPerWeek)} states a week</strong>; all states between{" "}
                {monthFormat.format(new Date(projection.finish.from))} and {monthFormat.format(new Date(projection.finish.to))}
              </>
            ) : (
              <strong>No projection</strong>
            )}
          </td>
        </tr>
        <tr>
          <th scope="row">
            <label htmlFor="snap-target">Target date</label>
          </th>
          <td>
            <form action="/ops" method="get" className={styles.target}>
              <input type="hidden" name="tab" value="programs" />
              <input type="hidden" name="view" value="snap-states" />
              <input id="snap-target" type="date" name="target" defaultValue={target ?? ""} />
              <button type="submit">Set</button>
            </form>
            {targeted && (
              <span>
                <strong>
                  {rate(targeted.unitsPerWeek)} units a week ({rate(targeted.statesPerWeek)} states a week)
                </strong>{" "}
                to finish by {calendarFormat.format(new Date(`${targeted.date}T00:00:00Z`))}
                {targeted.timesPace != null ? `: ${rate(targeted.timesPace)} times the pace` : ""}
              </span>
            )}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * SNAP by state: what the pace of landings projects, then each state's whole
 * documents, how far their units have come, and whether the state is finished.
 */
export function SnapStates({
  rows,
  projection,
  target,
  collectedAt,
  referenceMs,
}: {
  rows: SnapStateRow[];
  projection: SnapProjection | null;
  target: string | null;
  collectedAt: string | null;
  referenceMs: number;
}) {
  const finished = rows.filter((r) => r.finished).length;
  // By name: the codes put Alaska before Alabama.
  const byName = [...rows].sort((a, b) => stateName(a.jurisdiction).localeCompare(stateName(b.jurisdiction)));
  return (
    <section className={styles.card} aria-labelledby="ops-snap-states">
      <div className={styles.head}>
        <h2 id="ops-snap-states" className={styles.heading}>
          SNAP by state · {number(finished)} of {number(rows.length)} finished
          {collectedAt ? ` · updated ${ageLabel(collectedAt, referenceMs) ?? "just now"} ago` : ""}
        </h2>
        <a className={styles.back} href={bundlesTabHref("snap")}>
          All program bundles
        </a>
      </div>

      {projection && <Projection projection={projection} target={target} />}

      <div className={styles.scroll}>
        <table className={styles.table} aria-label="SNAP by state">
          <thead>
            <tr>
              <th scope="col">State</th>
              <th scope="col">Whole documents needed (units)</th>
              <th scope="col">In the corpus</th>
              <th scope="col" className={styles.num}>
                Units
              </th>
              <th scope="col" className={styles.num}>
                Landed
              </th>
              <th scope="col" className={styles.num}>
                Excluded with reason
              </th>
              <th scope="col" className={styles.num}>
                Refused
              </th>
              <th scope="col" className={styles.num}>
                Not tried
              </th>
              <th scope="col">Documents whole</th>
              <th scope="col">Program file</th>
              <th scope="col">PolicyEngine comparison</th>
              <th scope="col">Last landing</th>
            </tr>
          </thead>
          <tbody>
            {byName.map((row) => (
              <tr key={row.jurisdiction} className={row.finished ? styles.finished : undefined}>
                <th scope="row">
                  <a href={bundleHref(row.bundleId, "documents")}>{stateName(row.jurisdiction)}</a>
                </th>
                <td>
                  <Documents row={row} />
                </td>
                <td>
                  {row.documents === 0 ? (
                    <span className={styles.none}>None</span>
                  ) : row.held === row.documents ? (
                    "All"
                  ) : (
                    `${number(row.held)} of ${number(row.documents)}`
                  )}
                </td>
                <td className={styles.num}>{number(row.units)}</td>
                <td className={styles.num}>
                  {number(row.landed)}
                  {row.partly + row.inProgress > 0 && (
                    <span className={styles.line}>
                      {[
                        row.partly > 0 ? `${number(row.partly)} partly` : null,
                        row.inProgress > 0 ? `${number(row.inProgress)} in progress` : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  )}
                </td>
                <td className={styles.num}>{number(row.deferred)}</td>
                <td className={styles.num}>{number(row.refused)}</td>
                <td className={styles.num}>{number(row.notTried)}</td>
                <td>
                  {yesNo(row.whole)}
                  {row.documents > 0 && !row.whole && (
                    <span className={styles.line}>
                      {number(row.wholeDocuments)} of {number(row.documents)}
                    </span>
                  )}
                </td>
                <td>{row.programFile == null ? <span className={styles.none}>Not recorded</span> : yesNo(row.programFile)}</td>
                <td>
                  <Comparison row={row} />
                </td>
                <td>
                  {row.lastLandedAt ? (
                    <>
                      {dateFormat.format(new Date(row.lastLandedAt))}
                      {row.recentLandings > 0 && (
                        <span className={styles.line}>
                          {number(row.recentLandings)} in {PACE_WEEKS} weeks
                        </span>
                      )}
                    </>
                  ) : (
                    <span className={styles.none}>None</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
