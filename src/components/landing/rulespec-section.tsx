import type { CSSProperties } from "react";
import Link from "@/components/link";
import { LICENSE_LINKS } from "@/lib/licenses";
import { rulespecExamples } from "@/lib/rulespec-examples";
import { surfaces, tierLabel } from "@/lib/verify-data";
import { CtaArrow } from "./cta-link";
import { Reveal } from "./reveal";

/**
 * § III. The format the rules are written in, and the ways to use them.
 *
 * The app's line comes from /roadmap#available. The other three rows read their
 * name's status from the list /verify tests (`surfaces`), so this section
 * cannot give a surface a status /verify does not. The license lines link
 * to the licenses src/lib/licenses.ts records as checked (LICENSE_LINKS).
 */
const tierOf = (id: string) => {
  const surface = surfaces.find((s) => s.id === id);
  return surface ? tierLabel[surface.tier] : null;
};

const WAYS: {
  name: string;
  status: string | null;
  body: string;
  command?: string;
  link: { label: string; href: string; external?: boolean };
}[] = [
  {
    name: "The Axiom app",
    status: "Open to everyone",
    body: "The app shows the law and its encoding side by side, with a graph of what each rule depends on.",
    link: { label: "Open the app", href: "/app" },
  },
  {
    name: "Hosted API",
    status: tierOf("api"),
    body: "The API takes a household\u2019s facts and returns the result of a program\u2019s rules.",
    link: { label: "Read the API reference", href: "https://api.axiom.org/docs", external: true },
  },
  {
    name: "MCP server",
    status: tierOf("mcp"),
    body: "The server gives an AI agent tools to search the rules, read them and run them.",
    command: "npx -y @axiom-foundation/mcp",
    link: { label: "Read the documentation", href: "https://api.axiom.org/docs/mcp", external: true },
  },
  {
    name: "Rules engine",
    status: tierOf("engine"),
    body: "The engine runs the published rules on your own machine.",
    link: {
      label: "Get the engine on GitHub",
      href: "https://github.com/TheAxiomFoundation/axiom-rules-engine",
      external: true,
    },
  },
];

const BODY =
  "font-body text-[1.05rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty";

export function RuleSpecSection() {
  return (
    <section id="rulespec" className="relative z-1 pt-14 pb-18 px-8">
      <div className="max-w-[1180px] mx-auto">
        <Reveal className="text-center mb-14">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            III &middot; RuleSpec
          </span>
          <h2 className="heading-section mb-6 mt-2">
            One format. Four ways to use it.
          </h2>
          <p className="max-w-[680px] mx-auto font-body text-[1.2rem] text-[var(--color-ink-secondary)] leading-relaxed text-pretty">
            RuleSpec is the open format we write the rules in. Each rule
            carries its formula, the date it takes effect and the source it
            encodes, so a person and a program can read the same file.
          </p>
        </Reveal>

        <div className="grid items-start gap-x-14 gap-y-12 lg:grid-cols-[5fr_6fr]">
          {/* min-w-0: a grid item is otherwise as wide as its longest line
              of code, which pushes the column past a phone's screen. */}
          <Reveal className="min-w-0">
            <figure
              className="rs-code m-0"
              aria-label="RuleSpec encoding of 26 USC 1411(a), the net investment income tax"
            >
              <figcaption className="rs-code-bar">
                <span>RuleSpec</span>
                <span>26 USC 1411(a)</span>
              </figcaption>
              {/* One block for each line of the file, so a long line wraps
                  inside the figure and its rest hangs two characters in from
                  where the line starts. A line's leading spaces sit in a box
                  the stylesheet sizes, which lets a phone draw the indent at
                  half width; a copy of the block is still the file. */}
              <pre>
                <code>
                  {rulespecExamples.niit.split("\n").map((line, i) => {
                    const indent = line.length - line.trimStart().length;
                    return (
                      <span
                        key={i}
                        className="rs-code-line"
                        style={{ "--rs-indent": indent } as CSSProperties}
                      >
                        {indent > 0 && (
                          <span className="rs-code-indent">{line.slice(0, indent)}</span>
                        )}
                        {line.slice(indent)}
                      </span>
                    );
                  })}
                </code>
              </pre>
            </figure>
            <p className="mt-4 mb-0 font-body text-[0.95rem] text-[var(--color-ink-muted)] leading-relaxed">
              The net investment income tax, as we publish it. The file
              names the section it encodes and the sections it imports.
            </p>
          </Reveal>

          <Reveal delay={0.05} className="min-w-0">
            <ul className="m-0 list-none p-0">
              {WAYS.map((way) => (
                <li key={way.name} className="rs-way">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h3 className="rs-way-name m-0">{way.name}</h3>
                    {way.status && <span className="rs-status">{way.status}</span>}
                  </div>
                  <p className={`${BODY} mt-2 mb-0`}>{way.body}</p>
                  {way.command && (
                    <code className="rs-command">{way.command}</code>
                  )}
                  {way.link.external ? (
                    <a
                      href={way.link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cta-link mt-3"
                    >
                      {way.link.label}
                      <CtaArrow />
                    </a>
                  ) : (
                    <Link href={way.link.href} className="cta-link mt-3">
                      {way.link.label}
                      <CtaArrow />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
            <Link href="/roadmap#available" className="cta-link mt-8">
              See the status of every surface
              <CtaArrow />
            </Link>
          </Reveal>
        </div>

        <Reveal className="rs-license mt-16">
          <h3 className="rs-license-label m-0">Open by license</h3>
          <p className={`${BODY} m-0`}>
            We dedicate our encodings to the public domain under{" "}
            <a href={LICENSE_LINKS.encodings} target="_blank" rel="noopener noreferrer">
              CC0 1.0
            </a>
            , so anyone can use, copy and build on them. We
            release our engine, encoder, comparison tools and site under{" "}
            <a href={LICENSE_LINKS.code} target="_blank" rel="noopener noreferrer">
              MIT
            </a>
            .
          </p>
        </Reveal>
      </div>
    </section>
  );
}
