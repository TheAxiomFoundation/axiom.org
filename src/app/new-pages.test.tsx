import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

import RoadmapPage from './roadmap/page'
import AvailablePage from './available/page'
import WorkWithUsPage from './work-with-us/page'
import { PROGRAMS, RELEASE_LEVELS, YEARS } from '@/components/roadmap/roadmap-content'
import { surfaces } from '@/lib/verify-data'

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
  it('states one goal a year, the 13 programs and the three ways to use the rules', () => {
    const { container } = render(<RoadmapPage />)
    expect(screen.getByRole('heading', { level: 1, name: 'Building the rules infrastructure for US economic security' })).toBeInTheDocument()
    for (const y of YEARS) expect(screen.getByText(y.year)).toBeInTheDocument()
    // Each year leads with the one goal it is for.
    for (const y of YEARS) expect(screen.getByText(y.goal)).toBeInTheDocument()
    // The three ways to use the rules, each with where it stands today.
    for (const name of [/call the hosted api/i, /connect the mcp server/i, /run the rules engine locally/i]) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument()
    }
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
    expect(text).not.toMatch(/levels of validation|bronze|silver|gold/i)
    expect(text).not.toMatch(/PolicyEngine|MyFriendBen|Amplifi/)
  })
})

describe('/available', () => {
  it('lists every surface /verify tests, with its tier and limit', () => {
    const { container } = render(<AvailablePage />)
    for (const surface of surfaces) {
      expect(screen.getByRole('heading', { name: surface.name })).toBeInTheDocument()
    }
    expect(screen.getAllByText(/developer preview/i).length).toBeGreaterThan(0)
    expect(screen.getByRole('heading', { name: /in build and planned/i })).toBeInTheDocument()
    expectYearsAndNoPrices(container)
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
