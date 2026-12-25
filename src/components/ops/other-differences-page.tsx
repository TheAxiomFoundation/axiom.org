import { ArrowLeft } from "lucide-react";
import dashboard from "@/components/axiom/ops-dashboard.module.css";
import flow from "@/components/ops/flow/flow.module.css";
import type { otherDifferences, WrongLandedRule } from "@/lib/axiom/known-differences";
import { Amounts, day, Law } from "./known-differences-page";
import styles from "./known-differences.module.css";

function RulesTable({ id, title, note, rules }: { id: string; title: string; note: string; rules: WrongLandedRule[] }) {
  return (
    <section className={styles.panel} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p className={styles.reading}>
        {rules.length} rules. {note}
      </p>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Program and rule</th>
            <th scope="col">What the rule does</th>
            <th scope="col">What the law says</th>
            <th scope="col">Example</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((row) => (
            <tr key={row.n} id={`row-${row.n}`}>
              <th scope="row">
                <span className={styles.index}>{row.n}</span>
                {row.program}
                <span className={styles.cite}>{row.rule}</span>
                {row.run && <span className={styles.cite}>Result from a run</span>}
              </th>
              <td data-label="What the rule does">{row.does}</td>
              <td data-label="What the law says">
                <Law points={row.law} />
              </td>
              <td data-label="Example">
                {row.examples.map((example) => (
                  <div key={example.household} className={styles.example}>
                    {example.household}
                    <Amounts example={example} label="Rule" />
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Wrong results of programs without a list of their own, one row each. */
export function OtherDifferencesPage({ rows, rules, rulesCheckedOn }: typeof otherDifferences) {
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

        <p className={styles.reading}>
          At least two AI readers compared each rule below with its source text. {rules.filter((rule) => rule.run).length} of
          the {rules.length} rule results come from a run; the others come from reading the rule. A close case is one where a
          careful reader could decide that the rule is right.
        </p>
        <RulesTable
          id="rules-read"
          title="Rules with a likely wrong result in one case, used by a program"
          note={`Checked ${day(rulesCheckedOn)}. In the case of an example, do not rely on the program’s result. Each rule needs a new encoding. No fix date yet.`}
          rules={rules.filter((rule) => rule.read)}
        />
        <RulesTable
          id="rules-unread"
          title="Rules with a likely wrong result in one case, which changes no program’s result"
          note={`Checked ${day(rulesCheckedOn)}. In the case of an example, do not rely on the rule’s result. Each rule needs a new encoding. No fix date yet.`}
          rules={rules.filter((rule) => !rule.read)}
        />
      </div>
    </div>
  );
}
