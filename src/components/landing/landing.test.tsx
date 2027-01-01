import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

import { Hero } from '@/components/landing/hero'
import { TheGapSection } from '@/components/landing/the-gap-section'
import { POLICYBENCH } from '@/components/landing/policybench-board'
import { EncodedLawSection } from '@/components/landing/encoded-law-section'
import { EncoderSection } from '@/components/landing/encoder-section'
import { ApplicationsSection } from '@/components/landing/applications-section'
import { FoundationSection } from '@/components/landing/foundation-section'
import { RuleSpecSection } from '@/components/landing/rulespec-section'
import { rulespecExamples } from '@/lib/rulespec-examples'

describe('Landing sections', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders the hero with the tagline', () => {
    render(<Hero />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /computable law for all/i,
    )
  })

  it('sends "Explore the law" to the app at /app', () => {
    render(<Hero />)
    expect(screen.getByRole('link', { name: /explore the law/i })).toHaveAttribute(
      'href',
      '/app',
    )
  })

  it('says we are hiring in a notice over the headline', () => {
    render(<Hero />)
    const notice = screen.getByRole('link', { name: /we.re hiring/i })
    expect(notice).toHaveAttribute('href', '/careers')
    expect(notice).toHaveTextContent(/see the open roles/i)
    // The notice comes before the headline.
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(notice.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the gap section with problem framing', () => {
    render(<TheGapSection />)
    expect(
      screen.getByRole('heading', { name: /law for the digital era/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /the problem in benefits today/i }),
    ).toBeInTheDocument()
    for (const label of [/government systems, builders and AI/i, /a closer look at AI models/i]) {
      expect(screen.getByRole('heading', { level: 4, name: label })).toBeInTheDocument()
    }
    // The card holds today's picture only, a decoration that names the
    // encoder story's four kinds of tool. The story's last frame answers it.
    expect(screen.getByText(/the same law, encoded again and again/i)).toBeInTheDocument()
    expect(screen.getByText('Answers that can differ').closest('[aria-hidden]')).not.toBeNull()
    expect(screen.queryByRole('link', { name: /one set of rules/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/30 states/i)).not.toBeInTheDocument()
    // The board is PolicyBench's dated snapshot, redrawn: five models, each
    // with its maker's mark, its general score and its SNAP count, and a link
    // to the full board.
    const board = screen.getByRole('table')
    expect(within(board).getAllByRole('row')).toHaveLength(6)
    expect(within(board).getAllByText(new RegExp(`of ${POLICYBENCH.qualifying}$`))).toHaveLength(5)
    // The figures name their tolerance: PolicyBench counts an amount as
    // correct only within $1, and these count amounts within 10%.
    const gap = screen.getByRole('heading', { name: /a closer look at AI models/i }).closest('section, article, div')!.parentElement!
    expect(screen.getByText(/came within 10% of the right SNAP benefit in \d+% of cases among households that qualify/)).toBeInTheDocument()
    expect(screen.getByText(/is the top model.s score on tax and benefit questions/)).toBeInTheDocument()
    // The figure beside it is one model's; this one says it covers them all.
    expect(
      screen.getByText(
        new RegExp(`of SNAP benefits within 10% of the right amount, for\\s+households that qualify, across all ${POLICYBENCH.models} models\\.`),
      ),
    ).toBeInTheDocument()
    expect(gap.textContent).not.toMatch(/calculated .*correctly|answered correctly/i)
    expect(board.querySelectorAll('img[src^="/provider-marks/"]')).toHaveLength(5)
    expect(
      screen.getByRole('link', { name: /see all \d+ on policybench\.org/i }),
    ).toHaveAttribute('href', 'https://policybench.org')
    // The caption and the footnote both carry the snapshot date.
    expect(screen.getAllByText(/snapshot of [A-Z][a-z]+ \d{1,2}, \d{4}/).length).toBeGreaterThan(0)
    // This section names no person: the PolicyBench card describes the board only.
    expect(screen.queryByText(/ghenis/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/follow one benefits application/i)).not.toBeInTheDocument()
  })

  it('renders both layers (worked example removed)', () => {
    render(<EncodedLawSection />)
    expect(
      screen.getByRole('heading', { name: /two layers, both in the open/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /the primary text, gathered/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /encoded so anyone can compute them/i }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: /aca premium tax credit/i }),
    ).toBeNull()
  })

  it('renders the encoder section with the journey film', () => {
    render(<EncoderSection />)
    const stamp = screen.getByText('As of September 14, 2026: rulespec-us 647a064, test case 1 in us/statutes/7/2017/a.test.yaml.')
    expect(stamp.closest('figure')).toHaveTextContent('$182')
    expect(
      screen.getByRole('heading', { name: /we encode the law once, in the open/i }),
    ).toBeInTheDocument()
    // The terminal animation gave way to the journey film (scroll-
    // scrubbed on wide viewports, self-running elsewhere).
    expect(screen.queryByText(/axiom encode/i)).not.toBeInTheDocument()
    // The journey opens on the law library (jsdom matches no wide,
    // motion-allowed screen, so it renders the story at rest) and ends on
    // links to each step.
    expect(
      screen.getByRole('img', { name: /a law library/i }),
    ).toBeInTheDocument()
    // each step links to the real page behind it, under its caption and
    // again on the end cards
    for (const link of screen.getAllByRole('link', { name: /read § 2017/i })) {
      expect(link).toHaveAttribute('href', '/us/statute/7/2017/a')
    }
    // two steps link a citation path: step 2 is about the text of the
    // law, so its button opens § 2017(a) to read, and step 3 is about the
    // provisions' addresses, so its button opens the list of Title 7. No
    // other step does; they open the app (or the coverage page) instead
    for (const link of screen.getAllByRole('link', { name: /browse title 7/i })) {
      expect(link).toHaveAttribute('href', '/us/statute/7')
    }
    const readerLinks = ['/us/statute/7/2017/a', '/us/statute/7']
    for (const link of screen.getAllByRole('link')) {
      const href = link.getAttribute('href') ?? ''
      if (readerLinks.includes(href)) continue
      expect(href).not.toMatch(/^\/(us|uk|ca|nz)(-[a-z]+)?\//)
    }
    // The Read / Encode / Verify step cards stay removed.
    for (const step of ['Read', 'Encode', 'Verify']) {
      expect(
        screen.queryByRole('heading', { name: step }),
      ).not.toBeInTheDocument()
    }
  })

  // The encoding pipeline has no human review gate. Its gates are
  // deterministic checks, independent oracle cross-checks, and AI judges.
  // Claiming a human approver is comfort language for a step that does not
  // exist, and it has reached copy twice now — so it fails the build.
  // The journey's words: the encode beat names its checks, and nothing
  // is called certified, signed or sealed (the statute's own "certified as
  // eligible" is drawn on the canvas, never in the page text).
  it('keeps the journey captions inside the copy rules', () => {
    const { container } = render(<EncoderSection />)
    // the journey alone (the section's own copy may name the signed
    // apply manifest; the story's captions claim no signature)
    const journey = container.querySelector('.js-story, .jv-track')?.cloneNode(true) as HTMLElement | undefined
    // quotations of the statute keep its own words ("certified as eligible")
    journey?.querySelectorAll('[data-quote]').forEach((q) => q.remove())
    const text = journey?.textContent ?? ''
    // the encode step names its deterministic checks
    expect(text).toMatch(/we encode the law with AI, then run deterministic checks and transparent validation/i)
    expect(text).not.toMatch(/\b(certified|signed|sealed)\b/i)
  })

  it('claims no human review gate in the encoder section', () => {
    const { container } = render(<EncoderSection />)
    const text = container.textContent ?? ''

    expect(text).not.toMatch(/signs? off/i)
    expect(text).not.toMatch(/human (sign|review|oversight|approv)/i)
    expect(text).not.toMatch(/human-in-the-loop/i)
    expect(text).not.toMatch(/experts? (verify|review|check)/i)
  })

  // The AI-labs card links the chatbot: an OpenAI model with tool access to
  // the rules engine, used for US benefit and tax estimates (finbot-snap-demo
  // src/lib/model.ts, src/lib/tools.ts). 23 of its 34 headline outputs carry
  // no legal id and 18 are flagged incomplete, so no card may promise
  // accurate, certified, or verifiable answers.
  it('describes the chatbot without accuracy or certification claims', () => {
    const { container } = render(<ApplicationsSection />)
    const labels = [...container.querySelectorAll('[aria-label], [title]')].map(
      (el) => `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`,
    )
    const text = [container.textContent ?? '', ...labels].join(' ')

    expect(text).not.toMatch(/ground truth/i)
    expect(text).not.toMatch(/\baccurate\b/i)
    expect(text).not.toMatch(/\b(certified|verified|official)\b/i)
    expect(text).not.toMatch(/verifiable answers?/i)
    expect(text).not.toMatch(/every answer/i)
    expect(
      screen.getByRole('link', { name: /open demo: benefits and tax chatbot/i }),
    ).toHaveAttribute('href', '/demos?d=chatbot')
  })

  it('serves the four demo previews as posters, not live iframes, off desktop', () => {
    // Regression for the mobile-Safari crash guard: with the default
    // non-desktop media environment, no card may mount a live app
    // iframe — each renders its static poster instead.
    const { container } = render(<ApplicationsSection />)
    expect(container.querySelectorAll('iframe')).toHaveLength(0)
    const posters = [...container.querySelectorAll('.landing-demo-thumb img')].map(
      (img) => img.getAttribute('src'),
    )
    expect(posters).toEqual([
      '/demo-posters/workflow.png',
      '/demo-posters/chatbot.png',
      '/demo-posters/snap.png',
      '/demo-posters/app.png',
    ])
  })

  it('renders the applications section with four use cases', () => {
    render(<ApplicationsSection />)
    expect(
      screen.getByRole('heading', { name: /one encoding\. many places/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /calculators that audit themselves/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /rules a model can call/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /reform without rewriting/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /government in plain sight/i }),
    ).toBeInTheDocument()
  })

  it('shows the RuleSpec file as lines that wrap, with nothing to scroll sideways', () => {
    const { container } = render(<RuleSpecSection />)
    const figure = screen.getByRole('figure', { name: /rulespec encoding of 26 usc 1411\(a\)/i })
    const pre = figure.querySelector('pre')!
    // No scroll region: a block that never scrolls needs no tab stop.
    expect(pre).not.toHaveAttribute('tabindex')
    expect(pre).not.toHaveAttribute('role')
    const file = rulespecExamples.niit.split('\n')
    const lines = [...container.querySelectorAll('.rs-code-line')]
    expect(lines).toHaveLength(file.length)
    // Each line keeps its own text, leading spaces included, so a copy of
    // the block is still the file.
    expect(lines.map((line) => line.textContent)).toEqual(file)
    const deepest = lines.find((line) => line.textContent!.includes('net_investment_income,'))!
    expect(deepest.querySelector('.rs-code-indent')!.textContent).toBe(' '.repeat(14))
    expect((deepest as HTMLElement).style.getPropertyValue('--rs-indent')).toBe('14')
  })

  it('names the PolicyBench columns "In general" and "Specific program"', () => {
    render(<TheGapSection />)
    const heads = screen.getAllByRole('columnheader').map((th) => th.textContent)
    expect(heads.some((text) => /^\s*In general/.test(text!))).toBe(true)
    expect(heads.some((text) => /^\s*Specific program/.test(text!))).toBe(true)
    expect(heads.join(' ')).not.toMatch(/on one specific/i)
  })

  it('renders the coda as one call to action for each audience', () => {
    render(<FoundationSection />)
    expect(screen.getByRole('heading', { level: 2, name: /put the rules to work/i })).toBeInTheDocument()
    // Each audience's button opens its section of /work-with-us, and the
    // link beside it opens the contact form.
    for (const [button, contact, id] of [
      [/how we work with governments/i, /^share a project idea$/i, 'governments'],
      [/what builders can use/i, /tell us what you are building/i, 'builders'],
      [/a source of truth for ai/i, /start a conversation/i, 'ai-developers'],
      [/how to join us/i, /^get in touch$/i, 'support'],
    ] as const) {
      const page = screen.getByRole('link', { name: button })
      expect(page).toHaveClass('btn-primary')
      expect(page).toHaveAttribute('href', `/work-with-us#${id}`)
      const cta = screen.getByRole('link', { name: contact })
      expect(cta).toHaveClass('cta-link')
      expect(cta).toHaveAttribute('href', '/contact')
      expect(cta.closest('.coda-card')!.querySelector(`a[href="/work-with-us#${id}"]`)).not.toBeNull()
    }
    expect(screen.getByRole('link', { name: /we.re hiring/i })).toHaveAttribute('href', '/careers')
    // The pilot's funder, by its full name and its parent.
    expect(
      screen.getByText(/with support from the Public Benefit Innovation Fund, a program of Renaissance Philanthropy\./),
    ).toBeInTheDocument()
    // The one link that shows the address itself still opens an email.
    expect(screen.getByRole('link', { name: /anything else: hello@axiom\.org/i })).toHaveAttribute(
      'href',
      'mailto:hello@axiom.org',
    )
    // The license lines moved to the RuleSpec section, and the newsletter
    // signup to the news section.
    expect(screen.queryByText(/everything we publish/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/stay updated/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/fiscally sponsored/i)).not.toBeInTheDocument()
  })
})
