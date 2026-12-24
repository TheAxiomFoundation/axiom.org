import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { htmlCopy, sourceCopy } from '@/test/claim-copy'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

import AboutPage from '@/app/about/page'
import ValidationPage from '@/app/validation/page'
import VerifyPage from '@/app/verify/page'
import ReceiptsPage from '@/app/receipts/page'
import OverviewPage from '@/app/overview/page'
import { EncodedLawSection } from '@/components/landing/encoded-law-section'
import { EncoderSection } from '@/components/landing/encoder-section'
import { PlanningModelPage } from '@/components/ops/planning-model-page'

// Two facts the copy must not contradict, both read from code on 2026-10-03.
// - CI does not hold waived modules to their tests. rulespec-us known-validation-gaps.yaml
//   (2066cef61, 2026-10-02) lists 1,940 modules with an active waiver, and
//   the shared workflow rulespec-us pins (TheAxiomFoundation/.github
//   validate-rulespec.yml@df2dfb53) skips them in "Validate RuleSpec YAML",
//   "Execute RuleSpec companion tests" and "Validate RuleSpec proofs and
//   claims". Joined to axiom-oracles dashboard/public/data/
//   rule_verification.json (rulespec 54d90a72, 2026-09-28), they hold 23,735
//   of 34,810 US rules.
// - The encoder did not write every rule. Of those 34,810 rules, 16,280 match
//   only a manifest whose tool begins `axiom-encode encode`: 15,412 with the
//   exact `--apply` string, 822 from sandbox-recovered manifests, 27 from
//   three other `--apply (…)` variants, and 19 from one manifest whose tool is
//   bare `axiom-encode encode`. 15,279 match only one written by
//   `axiom-encode sign-applied-files` (backend manual, runner
//   manual-attestation, no model); 11,201 of those are the generated US
//   tariff schedule.
const RENDERED = [
  ['/about', () => render(<AboutPage />)],
  ['/validation', () => render(<ValidationPage />)],
  ['/verify', () => render(<VerifyPage />)],
  ['/receipts', () => render(<ReceiptsPage />)],
  ['/overview', () => render(<OverviewPage />)],
  ['/ (encoded law section)', () => render(<EncodedLawSection />)],
  ['/ (encoder section)', () => render(<EncoderSection />)],
  ['/ops/planning', () => render(<PlanningModelPage />)],
] as const

// /stack and /encoder render one selected stage at a time, so most of their
// copy never reaches the DOM in a test. Read those strings from source.
const SOURCES = [
  ['/stack', 'src/components/stack/stack-system-page.tsx'],
  ['/stack (trust overlay)', 'src/lib/stack-trust.ts'],
  ['/encoder', 'src/components/encoder/encoder-system-page.tsx'],
] as const

// Join text nodes with spaces so adjacent elements don't glue words together,
// and start a new line at each block element so a heading with no closing
// period never runs into the paragraph under it.
const BLOCK = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DIV', 'TD', 'TH', 'DD', 'DT', 'BUTTON', 'CAPTION', 'FIGCAPTION', 'PRE', 'SECTION', 'ARTICLE', 'BLOCKQUOTE', 'HEADER', 'FOOTER', 'FIGURE', 'SUMMARY', 'LABEL'])
function blockOf(node: Node) {
  let el = node.parentElement
  while (el && !BLOCK.has(el.tagName)) el = el.parentElement
  return el
}
function renderedText(renderSurface: () => ReturnType<typeof render>) {
  const { container, unmount } = renderSurface()
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  let block: Element | null = null
  while (walker.nextNode()) {
    const node = walker.currentNode
    const nodeBlock = blockOf(node)
    parts.push(nodeBlock === block ? ' ' : '\n', node.textContent ?? '')
    block = nodeBlock
  }
  unmount()
  return parts.join('').replace(/[^\S\n]+/g, ' ')
}

// Each string and each JSX sentence of a source file on its own line, so a
// listed sentence reads as the page prints it and one field never joins the next.
// A line break before an indent is a wrapped template, not a new block.
function sourceTextOf(source: string, path = 'probe.tsx') {
  return sourceCopy(path, source).map((text) => text.replace(/\n[ \t]+/g, ' ')).join('\n')
}
function sourceText(path: string) {
  return sourceTextOf(readFileSync(join(process.cwd(), path), 'utf8'), path)
}

// The downloadable PDF is rendered from this file (pdf/overview/README.md).
function pdfText() {
  return htmlCopy(readFileSync(join(process.cwd(), 'pdf/overview/axiom-overview.html'), 'utf8'))
}

// A line break, or a period followed by a space and a capital, quote or
// bracket, ends a sentence; "U.S.C. is" and "0.30" do not.
function sentences(text: string) {
  return text.split(/\n+|(?<=[.!?])\s+(?=[A-Z"“(\[])/).map((sentence) => sentence.trim()).filter(Boolean)
}

// "every rule", "every US rule", "all 34,810 rules", "each RuleSpec module",
// "every single rule".
const QUALIFIER = String.raw`(?:(?:of )?(?:our|the|its|US|U\.S\.|RuleSpec|encoded|published|federal|state|single|one|last|\d[\d,]*) )*`
const NOUN = String.raw`(?:draft encoding|draft|encoding|published rule|rule module|rule|module|provision|statute)s?`
const UNIVERSAL = String.raw`\b(?:every|each|all) ${QUALIFIER}${NOUN}\b`
const TESTED = String.raw`(?:tested|validated|verified|test suite|must compile|compiles? and pass|pass(?:es|ed)? (?:its|their|the) (?:companion )?tests?|pass(?:es|ed)? CI|passing tests|(?:has|have) been tested|(?:covered|backed) by tests|(?:ships|lands|comes) with (?:a |its )?(?:companion )?tests?|clears? (?:the |every |all |\w+ )?gates?)`
const AUTHOR = String.raw`(?:AI|agentic|agents?|models?|encoder|pipeline|Codex|GPT[\w.-]*|Claude|LLMs?)`

const UNIVERSAL_TESTING = [
  new RegExp(String.raw`${UNIVERSAL}.{0,80}\b${TESTED}`, 'i'),
  new RegExp(String.raw`\b${TESTED}.{0,30}${UNIVERSAL}`, 'i'),
  new RegExp(String.raw`\btests? ${UNIVERSAL}`, 'i'),
  /\b(?:rules|encodings|modules) (?:are|were) all (?:tested|validated|verified)\b/i,
  /\b(?:nothing|no (?:rule|encoding|module|draft)) (?:ships|merges|reaches the corpus|is published) without\b/i,
  /\bencoded,? (?:and |& )?(?:tested|verified|validated)\b/i,
]
const UNIVERSAL_AUTHORSHIP = [
  new RegExp(String.raw`${UNIVERSAL}(?: [^.]{0,40})? (?:is |are |was |were )?(?:produced|written|drafted|generated|encoded|came out of|comes out of) (?:by |of )?(?:an |the |our )?(?:AI )?${AUTHOR}`, 'i'),
  new RegExp(String.raw`\b${AUTHOR}s? (?:wrote|writes|encoded|encodes|drafted|drafts|generated|generates|produced|produces) (?:every|each|all)\b`, 'i'),
  new RegExp(String.raw`\b(?:every|each|all) ${NOUN} (?:has|have|comes with) (?:an |its )?agent logs?\b`, 'i'),
  /\bagent logs? (?:behind|for|from) (?:every|each|all)\b/i,
  /\bper-(?:encoding|rule) agent logs?\b/i,
  /\bpipeline output\b/i,
]

// "A draft must compile and pass its tests to merge", whatever its subject.
const MERGE_CLAIM = /\bmust compile and pass\b/i

// The approved sentences near a claim, exactly as the page prints them. Nothing
// else excuses a sentence: not a negation, a fraction or a waiver exception,
// because no pattern reads those reliably. So new wording near a claim, true or
// not, fails here until a person checks it and adds it.
const REVIEWED = [
  // /overview
  'A draft encoding must compile and pass its test suite before it merges, unless its module sits on a public waiver list.',
  // pdf/overview/axiom-overview.html
  'A draft must compile and pass its tests to merge, unless its module sits on a public waiver list, which covered 23,735 of our 36,004 US rules on December 14, 2026 (rulespec-us 309e9d9).',
]

// Sentences near a universal testing, authorship or merge claim, true or not.
function nearClaims(text: string) {
  const patterns = [...UNIVERSAL_TESTING, ...UNIVERSAL_AUTHORSHIP, MERGE_CLAIM]
  return sentences(text).filter((sentence) => patterns.some((re) => re.test(sentence)))
}

function expectOnlyReviewedClaims(text: string) {
  expect(
    nearClaims(text).filter((sentence) => !REVIEWED.includes(sentence)),
    'These sentences are near a claim that every rule is tested or encoder-written, or that merging requires passing tests. ' +
    'Reword each one, or, once a person has checked that it is true, add it exactly as printed to REVIEWED in src/app/waiver-authorship-claims.test.tsx.',
  ).toEqual([])
}

// Entries whose sentence is on none of these texts.
function unusedEntries(reviewed: string[], texts: string[]) {
  const found = texts.flatMap(nearClaims)
  return reviewed.filter((sentence) => !found.includes(sentence))
}

// A backstop: a page that says merging requires passing tests, or that CI
// runs the companion tests, names the public waiver list somewhere.
function expectWaiverDisclosure(text: string) {
  const claimsGate =
    /must compile and pass/i.test(text) ||
    /\bwe validate compil/i.test(text) ||
    /\bCI (runs|executes)\b[^.]{0,60}\btests?\b/i.test(text) ||
    /\bcompanion tests?\b[^.]{0,40}\b(run|pass)\b[^.]{0,20}\bin CI\b/i.test(text)
  if (claimsGate) expect(text).toMatch(/public waiver list/i)
}

describe('claim matcher', () => {
  const NEAR = [
    'Every encoding is tested in CI.',
    'Every US rule is tested.',
    'Each RuleSpec module passes its tests before it merges.',
    'Every rule in 26 U.S.C. is tested.',
    'Every encoding passes CI.',
    'Each draft encoding must compile and pass its test suite before it merges.',
    'Our rules are all tested.',
    'Statutes encoded & verified',
    'All 34,810 rules were written by the encoder.',
    'Each rule module is produced by an agentic encoder loop.',
    'The encoder wrote every rule.',
    'Our agents encoded each module.',
    'We publish the agent logs behind every encoding.',
    'Statutes encoded and tested',
    'Encoded, tested, and verified statutes',
    'CI tests every rule.',
    'We test every rule.',
    'Every rule ships with a companion test.',
    'Every module is covered by tests.',
    'No encoding merges without passing its tests.',
    'Every single rule is tested.',
    'Every rule clears four gates.',
    'Every rule in rulespec-us was written by an AI agent.',
    'Every rule was written by Codex.',
    'Every rule has an agent log.',
    'Every rule is tested, and the waiver list is empty.',
    'No exceptions: every rule is tested.',
    'Every rule passes CI with no exceptions at all.',
    'No rule merges without all of its tests passing.',
    'Not only is every rule tested, each one is verified against an oracle.',
    'CI has verified nearly every rule.',
    'Read the per-encoding agent logs.',
    'The published rules are pipeline output.',
    // No other clause excuses a claim.
    'Every rule is not documented, but each rule is tested.',
    'Each rule is tested, but every rule is not documented.',
    'Every rule is not documented, but each rule is tested on CI, not on a laptop.',
    'Every rule is not hand-written and is tested in CI.',
    'Every rule is tested, and modules merge unless they sit on a public waiver list.',
    'Modules outside the waiver list are reviewed, and every rule is tested.',
    'A draft must compile and pass its tests, but each module skips review unless it is on a public waiver list.',
    'A draft must compile and pass its tests, but modules skip the whole of a second review by a person unless they are on a public waiver list.',
    // True sentences near a claim need an entry in REVIEWED too.
    'Not every rule is tested in CI.',
    'We do not claim that every rule is tested.',
    'Fewer than half of all rules are verified against an oracle.',
    'Every rule is tested unless its module sits on a public waiver list.',
  ]
  const CLEAR = [
    "In September 2026, about 16,300 of our 34,810 US rules matched a signed manifest that names the encoder's apply step, and about 15,300 more (mostly the generated US tariff schedule) were signed in by manual attestation.",
    'When the encoder writes a module, the agent runs deterministic checks.',
    'The primary text every encoding points back to.',
    'Every rule cites the provision of law it encodes, and modules carry companion tests.',
  ]

  it('reads a heading apart from the next paragraph', () => {
    const text = renderedText(() =>
      render(
        <div>
          <h2>Every rule tested</h2>
          <p>A draft must pass its tests to merge unless its module sits on a public waiver list.</p>
        </div>,
      ),
    )
    expect(nearClaims(text)).toEqual(['Every rule tested'])
  })

  it('reads one string literal apart from the next', () => {
    const text = sourceTextOf(' ["Every encoding is tested in CI", "CI skips modules unless they are off the public waiver list"] ')
    expect(nearClaims(text)).toEqual(['Every encoding is tested in CI'])
  })

  it('reads one object field apart from the next object', () => {
    const text = sourceTextOf(`[
      { id: "check", detail: "CI runs companion tests, except for modules on the public waiver list." },
      { id: "run", detail: "Every rule is tested." },
    ]`)
    expect(nearClaims(text)).toEqual(['Every rule is tested.'])
    expect(nearClaims(sourceTextOf("const step = { title: 'Not every rule', detail: 'How we tested it' }"))).toEqual([])
  })

  it('finds a claim in a source string, over two lines and across a JSX link', () => {
    expect(nearClaims(sourceTextOf('const step = { detail: "Each rule is tested, but every rule is not documented." }'))).toHaveLength(1)
    expect(nearClaims(sourceTextOf('const step = { detail: `Every rule in the corpus\n    is tested in CI.` }'))).toEqual(['Every rule in the corpus is tested in CI.'])
    expect(nearClaims(sourceTextOf('const p = <p>Every <Link href="/r">rule</Link> is tested.</p>'))).toEqual(['Every rule is tested.'])
  })

  it('excuses a reviewed sentence in page text and in a source string', () => {
    for (const sentence of REVIEWED) {
      expectOnlyReviewedClaims(sentence)
      expectOnlyReviewedClaims(sourceTextOf(`const step = { detail: "${sentence}" }`))
    }
  })

  it('excuses only the exact sentence, and says how to add one', () => {
    for (const sentence of REVIEWED) {
      for (const text of [
        sentence.replace(/\.$/, ', and CI agrees.'),
        // The whole listed sentence inside a longer one.
        `${sentence} and CI agrees.`,
        `In short: ${sentence}`,
        // A listed sentence, then one that is not.
        `${sentence} Every rule is tested.`,
      ]) {
        expect(() => expectOnlyReviewedClaims(text), text).toThrow(/add it exactly as printed to REVIEWED/)
      }
    }
  })

  it('reports a list entry that no page uses', () => {
    const pages = ['Every rule is tested. We publish the code.', 'Each module is verified in CI.']
    expect(unusedEntries(['Every rule is tested.', 'Each module is verified in CI.'], pages)).toEqual([])
    expect(unusedEntries(['Every rule is tested.', 'Each module is verified.', 'Each module is verified in CI', 'All rules are tested.'], pages)).toEqual(['Each module is verified.', 'Each module is verified in CI', 'All rules are tested.'])
  })

  for (const sentence of NEAR) {
    it(`flags: ${sentence}`, () => {
      expect(nearClaims(sentence)).toEqual([sentence])
    })
  }
  for (const sentence of CLEAR) {
    it(`passes: ${sentence.slice(0, 60)}`, () => {
      expect(nearClaims(sentence)).toEqual([])
    })
  }
})

describe('waiver and encoder-authorship claims', () => {
  for (const [route, renderSurface] of RENDERED) {
    it(`${route} has no unreviewed testing or authorship claim`, () => {
      const text = renderedText(renderSurface)
      expectOnlyReviewedClaims(text)
      expectWaiverDisclosure(text)
    })
  }

  for (const [route, path] of SOURCES) {
    it(`${route} has no unreviewed testing or authorship claim`, () => {
      const text = sourceText(path)
      expectOnlyReviewedClaims(text)
      expectWaiverDisclosure(text)
    })
  }

  // An entry whose sentence has left the pages must not wait to excuse it later.
  it('every reviewed sentence is still on a page', () => {
    expect(unusedEntries(REVIEWED, [
      ...RENDERED.map(([, renderSurface]) => renderedText(renderSurface)),
      ...SOURCES.map(([, path]) => sourceText(path)),
      pdfText(),
    ])).toEqual([])
  })

  it('/verify lists the validation waivers as an open issue with their count', () => {
    const text = renderedText(() => render(<VerifyPage />))

    expect(text).toMatch(/1,930 US modules on a public waiver list/)
    expect(text).toMatch(/they hold 23,735 of our 36,004 US rules/)
    expect(text).toMatch(/all 1,930 still failed validation and 563 also failed their companion tests/)
    expect(text).toMatch(/Each waiver names an owner, an issue, and an expiry date/)
    expect(text).toMatch(/all 1,930 expire on March 8, 2027/)
    expect(text).toMatch(/we have since extended that date/)
  })

  it('the overview PDF print source has no unreviewed testing or authorship claim', () => {
    const text = pdfText()
    expectOnlyReviewedClaims(text)
    expectWaiverDisclosure(text)
  })

  it('keeps the size of the waiver list next to the merge claim on /overview and in its PDF', () => {
    // One card or list step: [^\n] keeps the match inside a single block.
    const count = /must compile and pass[^\n]{0,120}\bpublic waiver list\b[^\n]{0,60}\bcovered 23,735 of our 36,004 US rules/
    const pdfCountAndStamp = /must compile and pass[^\n]{0,120}\bpublic waiver list\b[^\n]{0,60}\bcovered 23,735 of our 36,004 US rules on December 14, 2026 \(rulespec-us 309e9d9\)/
    expect(renderedText(() => render(<OverviewPage />))).toMatch(count)
    expect(pdfText()).toMatch(pdfCountAndStamp)
    const stamp = 'As of December 14, 2026: rulespec-us 309e9d9, axiom-oracles 820f9e0 (oracle-data).'
    expect(renderedText(() => render(<OverviewPage />))).toContain(stamp)
  })

  it('/receipts says how many US rules the encoder wrote', () => {
    const text = renderedText(() => render(<ReceiptsPage />))

    expect(text).toMatch(/about 16,300 of our 34,810 US rules matched a signed manifest that names the encoder's apply step/)
    expect(text).toMatch(/signed in by manual attestation/)
  })
})
