import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

import RoadmapPage from './roadmap/page'
import WorkWithUsPage from './work-with-us/page'
import { COMING, COMING_AS_OF, PROGRAMS, RELEASE_LEVELS, YEARS } from '@/components/roadmap/roadmap-content'
import { BUILDERS } from '@/components/work-with-us/content'
import { surfaces, tierLabel } from '@/lib/verify-data'

// What these three pages never state: a dollar figure, or a month for a
// planned release. A month would turn a forecast into a commitment, so the
// pages give years only.
const OFF_THE_PAGE = [
  /\$\s?\d/,
  /\b(January|February|March|April|May|June|July|August|September|October|November) 20(27|28|29)\b/,
]

function expectYearsAndNoPrices(container: HTMLElement) {
  const text = container.textContent ?? ''
  for (const pattern of OFF_THE_PAGE) {
    expect(text).not.toMatch(pattern)
  }
}

describe('/roadmap', () => {
  it('states one goal a year and the 13 programs', () => {
    const { container } = render(<RoadmapPage />)
    expect(screen.getByRole('heading', { level: 1, name: 'Building the rules infrastructure for US economic security' })).toBeInTheDocument()
    for (const y of YEARS) expect(screen.getByText(y.year)).toBeInTheDocument()
    // Each year leads with the one goal it is for.
    for (const y of YEARS) expect(screen.getByText(y.goal)).toBeInTheDocument()
    expect(PROGRAMS).toHaveLength(13)
    expectYearsAndNoPrices(container)
  })

  it('lists the 13 programs in order, numbered without a leading zero', () => {
    const { container } = render(<RoadmapPage />)
    const rows = [...container.querySelectorAll('.rm-programs li')]
    expect(rows.map((row) => row.textContent)).toEqual(PROGRAMS.map((program, i) => `${i + 1}${program}`))
  })

  it('names the programs section and asks for other programs through the contact form', () => {
    render(<RoadmapPage />)
    expect(screen.getByRole('heading', { level: 2, name: 'The core 13 US economic security programs' })).toBeInTheDocument()
    const ask = screen.getByText(/if there.s another program you would like to see on this list/i)
    expect(ask).toHaveTextContent('We plan to release them in the order shown.')
    const link = within(ask).getByRole('link', { name: 'get in touch' })
    expect(link).toHaveAttribute('href', '/contact')
  })

  it('draws each release as the deck does, and says what the picture shows', () => {
    render(<RoadmapPage />)
    for (const level of RELEASE_LEVELS) {
      expect(screen.getByRole('heading', { level: 4, name: level.title })).toBeInTheDocument()
      expect(screen.getByRole('img', { name: level.picture })).toBeInTheDocument()
      // the words count what the picture draws
      const words = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
      const done = level.docs.filter(Boolean).length
      expect(level.docs).toHaveLength(12)
      expect(level.picture).toContain(
        done === 12 ? 'all twelve are encoded in full' : `${words[done]} are encoded in full and ${words[12 - done]} are not yet encoded`,
      )
    }
  })

  // Cut on December 29, 2026: the page states goals, not the steps to them.
  it('leaves out the milestones, the caveats panel and the validation levels', () => {
    const { container } = render(<RoadmapPage />)
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/milestones/i)
    expect(text).not.toMatch(/what moves these dates/i)
    // Whole words: the hosted API's limit names the "golden-household" case.
    expect(text).not.toMatch(/levels of validation|\b(bronze|silver|gold)\b/i)
    expect(text).not.toMatch(/PolicyEngine|MyFriendBen|Amplifi/)
  })
})

// What's available is a section of the roadmap; /available redirects to it.
describe('/roadmap, what you can use today', () => {
  const FEATURED = BUILDERS.options.map((option) => option.surface)

  it('leads with the three ways to use the rules, each with its status today and its 2027 plan', () => {
    const { container } = render(<RoadmapPage />)
    const band = container.querySelector('#available')! as HTMLElement
    expect(within(band).getByRole('heading', { level: 2, name: 'What you can use today' })).toBeInTheDocument()
    expect(within(band).getByRole('heading', { level: 3, name: 'Three ways to use the rules' })).toBeInTheDocument()
    const cards = [...band.querySelectorAll('.rm-surface')]
    expect(cards).toHaveLength(3)
    BUILDERS.options.forEach((option, i) => {
      const card = within(cards[i] as HTMLElement)
      expect(card.getByRole('heading', { level: 4, name: option.title })).toBeInTheDocument()
      // the status is the one /verify gives that surface
      const surface = surfaces.find((s) => s.id === option.surface)!
      expect(card.getByText(tierLabel[surface.tier])).toBeInTheDocument()
      expect(cards[i]).toHaveTextContent('In 2027')
      // A surface in developer preview is open today, so 2027 can't "open" it.
      expect(cards[i]).not.toHaveTextContent(/opens to builders/i)
    })
    // The page has one section on the ways to use the rules, and this is it.
    expect(container.querySelector('#surfaces')).toBeNull()
    expect(within(band).getByRole('link', { name: /check each claim yourself/i })).toHaveAttribute('href', '/verify')
  })

  it('lists every other surface /verify tests, with its status and limit', () => {
    const { container } = render(<RoadmapPage />)
    const band = container.querySelector('#available')! as HTMLElement
    const others = surfaces.filter((surface) => !FEATURED.includes(surface.id))
    // every surface /verify tests is on the page once, as a card or as a row
    expect(FEATURED.every((id) => surfaces.some((surface) => surface.id === id))).toBe(true)
    expect(others.length + FEATURED.length).toBe(surfaces.length)
    const rows = [...band.querySelectorAll('.rm-status > li')]
    expect(rows).toHaveLength(others.length)
    others.forEach((surface, i) => {
      const row = within(rows[i] as HTMLElement)
      expect(row.getByRole('heading', { level: 4, name: surface.name })).toBeInTheDocument()
      expect(row.getByText(tierLabel[surface.tier])).toBeInTheDocument()
      expect(rows[i]).toHaveTextContent(surface.claim)
      expect(rows[i]).toHaveTextContent(surface.limit)
    })
  })

  it('explains each status the list uses', () => {
    const { container } = render(<RoadmapPage />)
    const used = [...new Set(surfaces.map((s) => s.tier))]
    const terms = [...container.querySelectorAll('.rm-tiers dt')].map((dt) => dt.textContent)
    expect(terms.sort()).toEqual(used.map((tier) => tierLabel[tier]).sort())
  })

  it('lists what is in build and what is planned, with the date of that status', () => {
    const { container } = render(<RoadmapPage />)
    const band = container.querySelector('#coming')! as HTMLElement
    expect(within(band).getByRole('heading', { level: 2, name: 'In build and planned' })).toBeInTheDocument()
    for (const group of COMING) {
      expect(within(band).getByRole('heading', { level: 3, name: group.kicker })).toBeInTheDocument()
      for (const item of group.items) {
        expect(within(band).getByRole('heading', { level: 4, name: item.name })).toBeInTheDocument()
      }
    }
    expect(band).toHaveTextContent(`Status as of ${COMING_AS_OF}.`)
  })

  it('has no link back to the old address', () => {
    const { container } = render(<RoadmapPage />)
    expect(container.querySelector('a[href^="/available"]')).toBeNull()
  })
})

describe('/work-with-us', () => {
  it('has a section and a contact link for each audience', () => {
    const { container } = render(<WorkWithUsPage />)
    for (const id of ['governments', 'builders', 'ai-developers', 'research', 'support']) {
      expect(container.querySelector(`#${id}`)).not.toBeNull()
    }
    // Each audience's button goes to the contact form, and none opens an email.
    expect(container.querySelectorAll('a.btn-primary[href="/contact"]')).toHaveLength(5)
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull()
    // Builders see the three ways to build, each with the status /verify gives it.
    for (const name of [/call the hosted api/i, /connect the mcp server/i, /run the rules engine locally/i]) {
      expect(screen.getByRole('heading', { level: 4, name })).toBeInTheDocument()
    }
    expect(screen.getByText(/our first pilot with a state agency/i)).toBeInTheDocument()
    expectYearsAndNoPrices(container)
  })
})
