import { ArrowLeft } from "lucide-react";
import dashboard from "@/components/axiom/ops-dashboard.module.css";
import flow from "@/components/ops/flow/flow.module.css";
import type { OtherDifference } from "@/lib/axiom/known-differences";
import { Amounts, day, Law } from "./known-differences-page";
import styles from "./known-differences.module.css";

/** Wrong results of programs without a list of their own, one row each. */
export function OtherDifferencesPage({ rows }: { rows: OtherDifference[] }) {
  return (
    <div className={`${dashboard.dashboard} min-h-screen pt-28 pb-16`}>
      <div className={flow.wrap}>
        <a href="/ops" className={styles.back}>
          <ArrowLeft size={13} aria-hidden /> Operations
        </a>
        <header className={styles.header}>
          <p className={flow.eyebrow}>Axiom / Operations / Known differences</p>
          <h1 className={flow.title}>Other programs: where our rules and the law differ</h1>
          <p className={styles.meta}>
            This list is not complete: these programs can have other differences from the law. Arizona SNAP has{" "}
            <a href="/ops/known-differences/us-az/snap">its own list</a>.
          </p>
        </header>

        <section className={styles.panel} aria-labelledby="wrong-results">
          <h2 id="wrong-results">Programs that give a wrong result</h2>
          <table className={styles.table} data-table="rules">
            <thead>
              <tr>
                <th scope="col">Program and people affected</th>
                <th scope="col">What the program does</th>
                <th scope="col">What the law says</th>
                <th scope="col">Example</th>
                <th scope="col">What to do instead</th>
                <th scope="col">Fix</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.n} id={`row-${row.n}`}>
                  <th scope="row">
                    <span className={styles.index}>{row.n}</span>
                    {row.program}
                    <span className={styles.cite}>{row.affected}</span>
                    <span className={styles.cite}>Checked {day(row.checkedOn)}</span>
                  </th>
                  <td data-label="What the program does">{row.does}</td>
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
                  <td data-label="What to do instead">{row.instead}</td>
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
        </section>
      </div>
    </div>
  );
}
