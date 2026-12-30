import { USERS } from "./journey-live/layout";

// Where each beam meets a tool, as a share of the column's height.
const ENDS = [12.5, 37.5, 62.5, 87.5];

/** Dashed lines between one card and the four tools. */
function Lines({ join = false }: { join?: boolean }) {
  return (
    <svg className="rt-lines" viewBox="0 0 100 100" preserveAspectRatio="none">
      {ENDS.map((end, i) => {
        const mid = 44 + i * 4;
        const [from, to] = join ? [end, mid] : [mid, end];
        return (
          <path
            key={end}
            d={`M0,${from} C55,${from} 45,${to} 100,${to}`}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

/**
 * Today's picture, in the encoder story's hand and with its four kinds of
 * tool: the law on the left, each tool holding its own copy of the code (no
 * two marks match), and the four meeting at answers that can differ. The
 * story's last frame draws the same tools on one shared set of rules. The
 * picture is decoration; the paragraph above it says the same.
 */
export function RulesToday() {
  return (
    <div aria-hidden className="rt">
      <div className="rt-card rt-law">
        <span className="rt-kicker">The law</span>
        <span className="rt-law-title">Statutes, regulations and guidance</span>
        <span className="rt-prose">
          <i />
          <i />
          <i />
        </span>
      </div>
      <Lines />
      <ul className="rt-tools">
        {USERS.map((tool, i) => (
          <li key={tool.who} className="rt-card rt-tool">
            <span className="rt-tool-name">{tool.who}</span>
            <span className={`rt-code rt-code-${i}`}>
              <i />
              <i />
              <i />
              <i />
            </span>
          </li>
        ))}
      </ul>
      <Lines join />
      <p className="rt-result">Answers that can differ</p>
    </div>
  );
}
