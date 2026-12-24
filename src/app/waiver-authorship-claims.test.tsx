import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { htmlCopy } from '@/test/claim-copy'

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

// Strip JSX tags and entities so `every <Link>rule</Link> is tested` reads
// as one phrase. Each string literal and each closing block tag ends a line,
// so one array item or object field never borrows the next one's waiver
// clause.
function sourceTextOf(source: string) {
  return source
    .replace(/\{" "\}/g, ' ')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .replace(/(["`])\s*(?=[,;)\]}])/g, '$1\n')
    .replace(/<\/(?:p|li|h[1-6]|div|td|th|dd|dt|button|section|article|blockquote|header|footer|figure)>/g, '\n')
    .replace(/<\/?[A-Za-z][^<>\n]*>/g, ' ')
}
function sourceText(path: string) {
  return sourceTextOf(readFileSync(join(process.cwd(), path), 'utf8'))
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
const UNIVERSAL = String.raw`(?<!\bnot )\b(?:every|each|all) ${QUALIFIER}${NOUN}\b`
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

// A negation or fraction that scopes the quantifier itself passes: "Not every
// rule is tested", "We do not claim that every rule…", "Fewer than half of all
// rules…", "40% of all rules…". A "no" or "not" elsewhere in the sentence does
// not: "No exceptions: every rule is tested" is still a universal claim.
const SCOPED = /(?:\b(?:not|never|fewer than|less than)\b(?! only\b)[^.,;:—]{0,30}|\b(?:\d[\d.,]*%|half|most|some|none|few|many) of (?:our |the )?|^of )$/i
const NEGATED_PREDICATE = new RegExp(String.raw`${UNIVERSAL} (?:is|are|was|were) not\b(?! only\b)`, 'i')
function negated(sentence: string) {
  if (NEGATED_PREDICATE.test(sentence)) return true
  const hits = [...sentence.matchAll(/\b(?:every|each|all)\b/gi)]
  return hits.length > 0 && hits.every((m) => SCOPED.test(sentence.slice(0, m.index)))
}

// A testing claim passes when its own sentence carves out the waiver list,
// the way the approved wording does ("…before it merges, unless its module
// sits on a public waiver list"). A bare mention of the list does not.
const WAIVER_EXCEPTION = /\b(?:unless|except|outside|other than|not on)\b[^.]{0,80}\bwaiver list\b/i

// A claim stated outright in a clause of its own, with no exception after it,
// stands whatever another clause negates or excepts: "Every rule is not
// documented, but each rule is tested." It must open the sentence or follow
// ";", "but" or "whereas". After "every rule is not…" or "Not every rule…",
// "and", a comma or a dash also starts one; elsewhere they may only carry a
// negation or a leading exception on.
const EXCEPTION = String.raw`\b(?:unless|except|outside|other than|not on)\b`
const STATED = String.raw`(?:${UNIVERSAL} (?:(?:is|are|was|were) (?:tested|validated|verified|covered by tests|(?:written|produced|generated|encoded) by (?:an? |the |our )?(?:AI )?${AUTHOR})|passes (?:its tests|CI))|(?:(?:the|our) )?(?:CI|we|${AUTHOR}) (?:tests?|wrote|encoded) ${UNIVERSAL})\b(?!.*${EXCEPTION})`
const AFTER_NEGATION = String.raw`(?:^not (?:every|each|all) |${UNIVERSAL} (?:is|are|was|were) not\b).*?(?:\band|[,:](?: (?:so|yet|while|though|although))?| [—–-])`
const STANDS_ALONE = new RegExp(String.raw`(?:;|\bbut|\bwhereas|${AFTER_NEGATION}) ${STATED}|^${STATED}(?=[,;]| (?:but|and|[—–-]) )`, 'i')

// An exception to what modules do in a later clause doesn't qualify the claim
// before it: "Every rule is tested, and modules merge unless they sit on a
// public waiver list."
const MODULE_EXCEPTION = /[,;] (?:(?:and|but|then|while) )?(?:(?:new|an?|the) )?modules? [^.,;:—–]{1,40} unless (?:it|they)\b[^.]{0,80}\bwaiver list\b/gi
function withoutModuleExceptions(sentence: string) {
  return sentence.replace(MODULE_EXCEPTION, '')
}

// Sentences that make a universal testing or authorship claim.
function universalClaims(text: string) {
  return sentences(text).filter((original) => [original, withoutModuleExceptions(original)].some((sentence) => {
    if (STANDS_ALONE.test(sentence)) return true
    if (negated(sentence)) return false
    if (UNIVERSAL_TESTING.some((re) => re.test(sentence)) && !WAIVER_EXCEPTION.test(sentence)) return true
    return UNIVERSAL_AUTHORSHIP.some((re) => re.test(sentence))
  }))
}

function expectNoUniversalClaims(text: string) {
  expect(universalClaims(text)).toEqual([])
}

// A sentence that says a draft must compile and pass its tests to merge makes
// the waiver exception itself, whatever its subject ("A draft", "Each draft").
function unqualifiedMergeClaims(text: string) {
  return sentences(text).filter((original) => [original, withoutModuleExceptions(original)].some(
    (sentence) => /\bmust compile and pass\b/i.test(sentence) && !WAIVER_EXCEPTION.test(sentence),
  ))
}

// A backstop: a page that says merging requires passing tests, or that CI
// runs the companion tests, names the public waiver list somewhere.
function expectWaiverDisclosure(text: string) {
  expect(unqualifiedMergeClaims(text)).toEqual([])
  const claimsGate =
    /must compile and pass/i.test(text) ||
    /\bwe validate compil/i.test(text) ||
    /\bCI (runs|executes)\b[^.]{0,60}\btests?\b/i.test(text) ||
    /\bcompanion tests?\b[^.]{0,40}\b(run|pass)\b[^.]{0,20}\bin CI\b/i.test(text)
  if (claimsGate) expect(text).toMatch(/public waiver list/i)
}

describe('universal claim matcher', () => {
  const BANNED = [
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
    'Every rule that is neither repealed nor superseded is tested.',
    'Every rule is never less than fully tested.',
    'Not limited to U.S. law as every rule is tested.',
    // A negation covers only its own clause.
    'Every rule is not documented, but each rule is tested.',
    'Each rule is tested, but every rule is not documented.',
    'Every rule is not documented and each rule is tested.',
    'Every rule is not documented – each rule is tested.',
    'Not every rule is documented and each rule is tested.',
    'Every rule is not documented, and all 34,810 rules were written by the encoder.',
    'Every rule is not documented, but the encoder wrote every module.',
    // So does a waiver exception.
    'Every rule is documented unless its module sits on a public waiver list, but each rule is tested.',
    'Every rule is tested, and modules merge unless they sit on a public waiver list.',
    'Every rule is tested, and new modules merge unless they sit on a public waiver list.',
    'Every rule is tested, then modules merge unless they sit on a public waiver list.',
    'Every rule is tested; a module skips review unless it is on the waiver list.',
    'While every rule is tested, modules merge unless they sit on the waiver list.',
  ]
  const ALLOWED = [
    'A draft encoding must compile and pass its test suite before it merges, unless its module sits on a public waiver list (1,940 rulespec-us modules carried an active validation waiver on October 2, 2026, and they hold 23,735 of our 34,810 US rules; each waiver names an owner, an issue and an expiry date).',
    "In September 2026, about 16,300 of our 34,810 US rules matched a signed manifest that names the encoder's apply step, and about 15,300 more (mostly the generated US tariff schedule) were signed in by manual attestation.",
    'Not every rule is tested in CI.',
    'When the encoder writes a module, the agent runs deterministic checks.',
    'The primary text every encoding points back to.',
    'Every rule cites the provision of law it encodes, and modules carry companion tests.',
    'We do not claim that every rule is tested.',
    'Fewer than half of all rules are verified against an oracle.',
    'Not all rules are tested.',
    'Of all rules, 40% sit on a surface an oracle has verified.',
    'No, every rule is not tested.',
    'Every rule is not yet tested.',
    'We have not yet tested every rule.',
    'We do not yet test every rule.',
    'Not yet every rule is tested.',
    'Every rule is not so far tested.',
    'Every rule is not tested, and each rule is not verified.',
    'Every rule is not tested, and neither is every module verified.',
    'Every rule should be tested, but every rule is not.',
    'Every rule is not documented, nor is it tested.',
    'We do not say every rule is tested and every module is verified.',
    'It is not as though every rule is tested.',
    'In CI, unless its module sits on a public waiver list, every rule is tested.',
    'In CI, modules must compile and pass their tests unless they sit on a public waiver list.',
    'Except for modules on the public waiver list, every rule is documented, and each rule is tested.',
    'Every rule is tested — by CI, the oracle and a person — unless its module sits on the waiver list.',
    'Every rule is tested and verified unless its module sits on a public waiver list.',
  ]

  it('keeps a heading from borrowing the next paragraph\'s waiver clause', () => {
    const text = renderedText(() =>
      render(
        <div>
          <h2>Every rule tested</h2>
          <p>A draft must pass its tests to merge unless its module sits on a public waiver list.</p>
        </div>,
      ),
    )
    expect(universalClaims(text)).toEqual(['Every rule tested'])
  })

  it('reads a claim across a <br>', () => {
    expect(universalClaims(renderedText(() => render(<h2>Every rule<br />is tested.</h2>)))).toHaveLength(1)
    expect(universalClaims(sourceTextOf('<h2>Every rule<br />is tested.</h2>'))).toHaveLength(1)
  })

  it('keeps a merge claim from borrowing another clause\'s waiver exception', () => {
    const borrowed = 'A draft must compile and pass its tests, but modules skip review unless they sit on a public waiver list.'
    expect(unqualifiedMergeClaims(borrowed)).toEqual([borrowed])
    expect(unqualifiedMergeClaims('In CI, modules must compile and pass their tests unless they sit on a public waiver list.')).toEqual([])
  })

  it('keeps one string literal from borrowing the next one\'s waiver clause', () => {
    const text = sourceTextOf(' ["Every encoding is tested in CI", "CI skips modules unless they are off the public waiver list"] ')
    expect(universalClaims(text)).toHaveLength(1)
  })

  it('keeps one object field from borrowing the next object\'s waiver clause', () => {
    const text = sourceTextOf(`[
      { id: "check", detail: "CI runs companion tests, except for modules on the public waiver list." },
      { id: "run", detail: "Every rule is tested." },
    ]`)
    const claims = universalClaims(text)
    expect(claims).toHaveLength(1)
    expect(claims[0]).toContain('Every rule is tested.')
  })

  for (const sentence of BANNED) {
    it(`flags: ${sentence}`, () => {
      expect(universalClaims(sentence)).toEqual([sentence])
    })
  }
  for (const sentence of ALLOWED) {
    it(`allows: ${sentence.slice(0, 60)}`, () => {
      expect(universalClaims(sentence)).toEqual([])
    })
  }
})

describe('waiver and encoder-authorship claims', () => {
  for (const [route, renderSurface] of RENDERED) {
    it(`${route} claims no universal testing or encoder authorship`, () => {
      const text = renderedText(renderSurface)
      expectNoUniversalClaims(text)
      expectWaiverDisclosure(text)
    })
  }

  for (const [route, path] of SOURCES) {
    it(`${route} claims no universal testing or encoder authorship`, () => {
      const text = sourceText(path)
      expectNoUniversalClaims(text)
      expectWaiverDisclosure(text)
    })
  }

  it('/verify lists the validation waivers as an open issue with their count', () => {
    const text = renderedText(() => render(<VerifyPage />))

    expect(text).toMatch(/1,930 US modules on a public waiver list/)
    expect(text).toMatch(/they hold 23,735 of our 36,004 US rules/)
    expect(text).toMatch(/all 1,930 still failed validation and 563 also failed their companion tests/)
    expect(text).toMatch(/Each waiver names an owner, an issue, and an expiry date/)
    expect(text).toMatch(/all 1,930 expire on March 8, 2027/)
    expect(text).toMatch(/we have since extended that date/)
  })

  // The downloadable PDF is rendered from this file (pdf/overview/README.md).
  it('the overview PDF print source claims no universal testing or encoder authorship', () => {
    const text = htmlCopy(readFileSync(join(process.cwd(), 'pdf/overview/axiom-overview.html'), 'utf8'))
    expectNoUniversalClaims(text)
    expectWaiverDisclosure(text)
  })

  it('keeps the size of the waiver list next to the merge claim on /overview and in its PDF', () => {
    // One card or list step: [^\n] keeps the match inside a single block.
    const count = /must compile and pass[^\n]{0,120}\bpublic waiver list\b[^\n]{0,60}\bcovered 23,735 of our 36,004 US rules/
    const pdfCountAndStamp = /must compile and pass[^\n]{0,120}\bpublic waiver list\b[^\n]{0,60}\bcovered 23,735 of our 36,004 US rules on December 14, 2026 \(rulespec-us 309e9d9\)/
    expect(renderedText(() => render(<OverviewPage />))).toMatch(count)
    expect(htmlCopy(readFileSync(join(process.cwd(), 'pdf/overview/axiom-overview.html'), 'utf8'))).toMatch(pdfCountAndStamp)
    const stamp = 'As of December 14, 2026: rulespec-us 309e9d9, axiom-oracles 820f9e0 (oracle-data).'
    expect(renderedText(() => render(<OverviewPage />))).toContain(stamp)
  })

  it('/receipts says how many US rules the encoder wrote', () => {
    const text = renderedText(() => render(<ReceiptsPage />))

    expect(text).toMatch(/about 16,300 of our 34,810 US rules matched a signed manifest that names the encoder's apply step/)
    expect(text).toMatch(/signed in by manual attestation/)
  })
})
