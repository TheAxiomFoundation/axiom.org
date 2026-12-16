import styles from "./tier-projections.module.css";
import { ageLabel } from "@/lib/axiom/encoding-pipeline";
import { bundlesTabHref } from "@/lib/axiom/program-bundles";
import { PACE_WEEKS, RECENT_WEEKS, type ProjectionRow, type TierProjection } from "@/lib/axiom/tier-projections";

const number = (value: number) => value.toLocaleString("en-US");
const YEAR_MS = 365.25 * 86_400_000;

/** A pace: one decimal under ten a week, whole above. */
export function paceLabel(pace: number): string {
  if (pace === 0) return "0";
  if (pace < 0.1) return "<0.1";
  return pace < 10 ? pace.toFixed(1).replace(/\.0$/, "") : number(Math.round(pace));
}

/** Past this many years a date says nothing: the cell names the year it is after. */
const HORIZON_YEARS = 10;

const month = (at: number) =>
  new Date(at).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "America/New_York" });

/** What the Expected finish cell says: a date range, or why there is none. */
export function finishLabel(row: ProjectionRow, now: number): string {
  if (row.status === "done") return "Done";
  if (row.status === "blocked") return "No projection: blocked";
  if (row.status === "no_pace" || !row.finish) {
    return row.pace == null ? "No projection: pace not known" : `No projection: nothing landed in ${PACE_WEEKS} weeks`;
  }
  const horizon = now + HORIZON_YEARS * YEAR_MS;
  const { from, to, open } = row.finish;
  if (from > horizon) return `After ${new Date(horizon).toLocaleDateString("en-US", { year: "numeric", timeZone: "America/New_York" })}`;
  if (open || to > horizon) return `${month(open ? to : from)} or later`;
  return month(from) === month(to) ? month(from) : `${month(from)} – ${month(to)}`;
}

function Row({ row, tier, now, head }: { row: ProjectionRow; tier: TierProjection; now: number; head?: boolean }) {
  const lastWeek = row.weeks?.length ? row.weeks[row.weeks.length - 1] : null;
  const ran = ageLabel(row.lastRunAt, now);
  return (
    <tr className={head ? styles.tierRow : undefined}>
      <th scope="row">
        {head ? (
          <>
            Tier {tier.index}
            <span>{tier.tier === "screener" ? "screener-level parity" : "full bundle"} · all programs</span>
          </>
        ) : (
          <a href={bundlesTabHref(row.key)}>{row.label}</a>
        )}
      </th>
      <td>
        {row.pace == null ? (
          <span className={styles.none}>—</span>
        ) : (
          <>
            <strong>{paceLabel(row.pace)}</strong>
            {lastWeek != null && <span className={styles.sub}>{number(lastWeek)} in the last 7 days</span>}
          </>
        )}
      </td>
      <td>
        <span className={row.active ? styles.active : styles.idle}>{row.active ? "Active" : "Idle"}</span>
        <span className={styles.sub}>{ran ? `last run ${ran} ago` : "no run yet"}</span>
      </td>
      <td>
        <strong>{number(row.runnable)}</strong> runnable
        {row.blocked > 0 && <span className={styles.sub}>{number(row.blocked)} blocked: not in the corpus</span>}
      </td>
      <td className={row.status === "projected" ? undefined : styles.none}>
        {finishLabel(row, now)}
        {row.status === "projected" && row.blocked > 0 && <span className={styles.sub}>runnable only</span>}
      </td>
    </tr>
  );
}

/**
 * When each tier finishes at the pace provisions land: one table, a row per
 * tier and per program in it.
 */
export function TierProjections({ tiers, referenceMs }: { tiers: TierProjection[]; referenceMs: number }) {
  if (!tiers.length) return null;
  return (
    <section className={styles.card} aria-labelledby="ops-tier-projections">
      <h2 id="ops-tier-projections" className={styles.heading}>
        When each tier finishes
      </h2>
      <div className={styles.scroll}>
        <table className={styles.table} aria-labelledby="ops-tier-projections">
          <thead>
            <tr>
              <th scope="col">Tier and program</th>
              <th scope="col">Landed per week · last {PACE_WEEKS} weeks</th>
              <th scope="col">Working on it</th>
              <th scope="col">Left to land · provisions</th>
              <th scope="col">
                Expected finish · at the {RECENT_WEEKS}-week and {PACE_WEEKS}-week pace
              </th>
            </tr>
          </thead>
          {tiers.map((tier) => (
            <tbody key={tier.tier}>
              <Row row={tier.all} tier={tier} now={referenceMs} head />
              {tier.programs.map((row) => (
                <Row key={row.key} row={row} tier={tier} now={referenceMs} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
