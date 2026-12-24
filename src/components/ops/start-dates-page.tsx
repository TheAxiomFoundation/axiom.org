import { ArrowLeft } from "lucide-react";
import dashboard from "@/components/axiom/ops-dashboard.module.css";
import flow from "@/components/ops/flow/flow.module.css";
import styles from "./known-differences.module.css";
import { knownDifferencesHref } from "@/lib/axiom/known-differences";
import type { ArizonaStart, StartDates } from "@/lib/axiom/start-dates";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const count = (n: number) => n.toLocaleString("en-US");

const roles: Record<ArizonaStart["role"], string> = {
  output: "Output module of the program",
  used: "Used by an output module",
};

/** Start dates without support: the warning, the three classes, and Arizona SNAP rule by rule. */
export function StartDatesPage({ list }: { list: StartDates }) {
  const { modules, placeholder, arizona } = list;
  const arizonaHref = knownDifferencesHref(arizona.bundle);
  return (
    <div className={`${dashboard.dashboard} min-h-screen pt-28 pb-16`}>
      <div className={flow.wrap}>
        <a href="/ops" className={styles.back}>
          <ArrowLeft size={13} aria-hidden /> Operations
        </a>
        <header className={styles.header}>
          <p className={flow.eyebrow}>Axiom / Operations / Known differences</p>
          <h1 className={flow.title}>Rules whose source does not state their start date</h1>
          <p className={styles.meta}>
            United States rules at commit {list.commit.slice(0, 9)}. Checked {day(list.checkedOn)}.
          </p>
        </header>

        <section className={styles.warning} aria-label="Before you use an older month">
          <p>
            <strong>
              {count(modules.refused)} of {count(modules.checked)} rule files that we could check have a start date that
              their own source does not support.
            </strong>{" "}
            This does not mean that the date is wrong.
          </p>
          <p>
            <strong>For a past month, check that the rule was in force before you rely on the answer.</strong>
          </p>
        </section>

        <section className={styles.panel} aria-labelledby="classes">
          <h2 id="classes">What each kind of start date does to an answer</h2>
          <table className={styles.table} data-table="classes">
            <thead>
              <tr>
                <th scope="col">Kind</th>
                <th scope="col">Start date in the file</th>
                <th scope="col">Effect on an answer</th>
                <th scope="col">Rule files</th>
                <th scope="col">Read by a program</th>
              </tr>
            </thead>
            <tbody>
              {list.classes.map((row) => (
                <tr key={row.id} id={row.id}>
                  <th scope="row">{row.name}</th>
                  <td data-label="Start date in the file">{row.start}</td>
                  <td data-label="Effect on an answer">{row.effect}</td>
                  <td data-label="Rule files">{count(row.modules)}</td>
                  <td data-label="Read by a program">{count(row.readByProgram)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.reading}>
            We could not check {count(modules.notCheckable)} more files. {count(placeholder.notCheckable)} of them also
            have the placeholder, so {count(placeholder.all)} files have it in total.
          </p>

          <h3>Programs that read the most files with the placeholder</h3>
          <table className={styles.table} data-table="programs">
            <thead>
              <tr>
                <th scope="col">Program</th>
                <th scope="col">Rule files</th>
              </tr>
            </thead>
            <tbody>
              {list.placeholderPrograms.map((row) => (
                <tr key={row.program}>
                  <th scope="row">{row.program}</th>
                  <td data-label="Rule files">{count(row.modules)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className={styles.panel} aria-labelledby="arizona">
          <h2 id="arizona">Arizona SNAP</h2>
          <p className={styles.reading}>
            {arizona.refusedOutputs} of the {arizona.outputs} output modules have a start date without support. We ran
            21 test households with the supported dates instead: no amount changed, but the program gave no answer for some
            months.
            {arizonaHref ? (
              <>
                {" "}
                <a href={arizonaHref}>Where the Arizona program and the law differ</a>
              </>
            ) : null}
          </p>
          <table className={styles.table} data-table="arizona">
            <thead>
              <tr>
                <th scope="col">Rule file</th>
                <th scope="col">Start date in the file</th>
                <th scope="col">Date that the source states</th>
                <th scope="col">Months affected</th>
              </tr>
            </thead>
            <tbody>
              {arizona.rows.map((row) => (
                <tr key={row.rule}>
                  <th scope="row">
                    {row.rule}
                    <span className={styles.cite}>{roles[row.role]}</span>
                  </th>
                  <td data-label="Start date in the file">{row.start}</td>
                  <td data-label="Date that the source states">{row.supported ? day(row.supported) : "None"}</td>
                  <td data-label="Months affected">{row.months}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
