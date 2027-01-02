import { ArrowLeft } from "lucide-react";
import dashboard from "@/components/axiom/ops-dashboard.module.css";
import flow from "@/components/ops/flow/flow.module.css";
import styles from "./known-differences.module.css";
import type { DifferenceExample, KnownDifference, KnownDifferences, LawPoint } from "@/lib/axiom/known-differences";
import { bundleHref } from "@/lib/axiom/program-bundles";
import { START_DATES_HREF, startDates } from "@/lib/axiom/start-dates";

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "For 7 of them, an entry gives the correct result under the conditions stated." */
const withEntry = (rows: KnownDifference[]) =>
  `For ${rows.filter((row) => row.hasEntry).length} of them, an entry gives the correct result under the conditions stated.`;

export function Amounts({ example, label = "Program" }: { example: DifferenceExample; label?: string }) {
  return (
    <span className={styles.amounts}>
      <span>
        {label} <b>{example.program}</b>
      </span>
      <span>
        Correct <strong>{example.correct}</strong>
      </span>
      {example.note ? <span className={styles.muted}>{example.note}</span> : null}
    </span>
  );
}

export function Law({ points }: { points: LawPoint[] }) {
  return points.map((point) => (
    <p key={point.text}>
      {point.text}
      {point.cite ? <span className={styles.cite}>{point.cite}</span> : null}
    </p>
  ));
}

/** The cells both tables end with: the law, the examples, and what to enter instead. */
function DifferenceCells({ row }: { row: KnownDifference }) {
  return (
    <>
      <td data-label="What the law says">
        <Law points={row.law} />
      </td>
      <td data-label="Example">
        {row.examples.map((example) => (
          <div key={example.household} className={styles.example}>
            {example.household}
            <Amounts example={example} />
          </div>
        ))}
      </td>
      <td data-label="What to enter instead, and when">
        {row.hasEntry ? (
          row.entry.map((text) => <p key={text}>{text}</p>)
        ) : (
          <p>
            <strong>No correct entry.</strong>{" "}
            Do not rely on the program’s result.
          </p>
        )}
      </td>
    </>
  );
}

function RowName({ row }: { row: KnownDifference }) {
  return (
    <th scope="row">
      <span className={styles.index}>{row.n}</span>
      {row.household}
    </th>
  );
}

/** One program's known differences from the law: the warning first, then the rows a user can look up. */
export function KnownDifferencesPage({ list }: { list: KnownDifferences }) {
  const { warning } = list;
  return (
    <div className={`${dashboard.dashboard} min-h-screen pt-28 pb-16`}>
      <div className={flow.wrap}>
        <a href={bundleHref(list.id)} className={styles.back}>
          <ArrowLeft size={13} aria-hidden /> {list.program} in Program coverage
        </a>
        <header className={styles.header}>
          <p className={flow.eyebrow}>Axiom / Operations / Known differences</p>
          <h1 className={flow.title}>{list.program}: where our program and the law differ</h1>
          <p className={styles.meta}>
            Benefit months {list.period}. Checked {day(list.checkedOn)}.
          </p>
        </header>

        <section className={styles.warning} aria-label="Before you use the program">
          {warning.served && (
            <p>
              <strong>{warning.served}</strong>
            </p>
          )}
          <p>
            <strong>{warning.headline}</strong> {warning.reason}
          </p>
          <div className={styles.example}>
            {warning.example.household}
            <Amounts example={warning.example} />
          </div>
          <p>
            <strong>{list.useRule.headline}</strong> {list.useRule.body}
          </p>
          {startDates.arizona.bundle === list.id ? (
            <p>
              <a href={`${START_DATES_HREF}#arizona`}>Rules whose source does not state their start date</a>
            </p>
          ) : null}
        </section>

        <details className={styles.fold}>
          <summary>How to read the examples</summary>
          <ul>
            {list.howToRead.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>

        <section className={styles.panel} aria-labelledby="rules">
          <h2 id="rules">Rules that give a wrong result</h2>
          <p className={styles.reading}>
            {list.rules.length} rules. {withEntry(list.rules)}
          </p>
          <p className={styles.reading}>{list.fixSummary}</p>
          <table className={styles.table} data-table="rules">
            <thead>
              <tr>
                <th scope="col">Household affected</th>
                <th scope="col">What the program does</th>
                <th scope="col">What the law says</th>
                <th scope="col">Example</th>
                <th scope="col">What to enter instead, and when</th>
                <th scope="col">Fix</th>
              </tr>
            </thead>
            <tbody>
              {list.rules.map((row) => (
                <tr key={row.n} id={`rule-${row.n}`}>
                  <RowName row={row} />
                  <td data-label="What the program does">{row.program}</td>
                  <DifferenceCells row={row} />
                  <td data-label="Fix">
                    <p>
                      <strong>{row.fix.date}</strong>
                    </p>
                    <p>{row.fix.work}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>{list.refusedMember.title}</h3>
          <table className={styles.table} data-table="refused">
            <thead>
              <tr>
                <th scope="col">Refused member</th>
                <th scope="col">Income that counts</th>
              </tr>
            </thead>
            <tbody>
              {list.refusedMember.rows.map((row) => (
                <tr key={row.member}>
                  <th scope="row">{row.member}</th>
                  <td data-label="Income that counts">
                    <Law points={[{ text: row.counts, cite: row.cite }]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.refusedMember.notes.map((note) => (
            <p key={note} className={styles.reading}>
              {note}
            </p>
          ))}
        </section>

        <section className={styles.panel} aria-labelledby="situations">
          <h2 id="situations">Situations with no rule or no question yet</h2>
          <p className={styles.reading}>
            {list.situations.length} situations. {withEntry(list.situations)}
          </p>
          <p className={styles.reading}>{list.situationsFixSummary}</p>
          <table className={styles.table} data-table="situations">
            <thead>
              <tr>
                <th scope="col">Situation</th>
                <th scope="col">What the law says</th>
                <th scope="col">Example</th>
                <th scope="col">What to enter instead, and when</th>
              </tr>
            </thead>
            <tbody>
              {list.situations.map((row) => (
                <tr key={row.n} id={`situation-${row.n}`}>
                  <RowName row={row} />
                  <DifferenceCells row={row} />
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className={styles.panel} aria-labelledby="readings">
          <h2 id="readings">Points where the law can be read in two ways</h2>
          <table className={styles.table} data-table="readings">
            <thead>
              <tr>
                <th scope="col">Point</th>
                <th scope="col">Example</th>
                <th scope="col">Program</th>
                <th scope="col">Other reading</th>
              </tr>
            </thead>
            <tbody>
              {list.readings.map((row) => (
                <tr key={row.point}>
                  <th scope="row">
                    {row.point}
                    <span className={styles.cite}>{row.cite}</span>
                  </th>
                  <td data-label="Example">{row.household ?? "—"}</td>
                  <td data-label="Program">{row.program}</td>
                  <td data-label="Other reading">{row.other}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.reading}>{list.openReadings}</p>
        </section>

        <section className={styles.panel} aria-labelledby="more-gaps">
          <h2 id="more-gaps">More gaps, without a worked example (a selection)</h2>
          <ul className={styles.gaps}>
            {list.moreGaps.map((gap) => (
              <li key={gap.text}>
                {gap.text}
                {gap.cite ? <span className={styles.cite}>{gap.cite}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
