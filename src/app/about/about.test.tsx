import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

// Mock next/link
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

import { existsSync } from 'node:fs'
import AboutPage from '@/app/about/page'
import { USERS } from '@/components/landing/journey-live/layout'
import { UPDATES_URL } from '@/lib/launch'

describe('AboutPage', () => {
  it('renders the page title and descriptor', () => {
    render(<AboutPage />)
    expect(screen.getByRole('heading', { level: 1, name: 'Computable law for all' })).toBeInTheDocument()
    expect(screen.getByText('About the Axiom Foundation')).toBeInTheDocument()
    expect(screen.getByText(/machine-readable encodings of the/i)).toBeInTheDocument()
  })

  it('links each tile at the top to a band on the page', () => {
    const { container } = render(<AboutPage />)
    const tiles = [...container.querySelectorAll('nav[aria-label="On this page"] a')]
    expect(tiles.map((tile) => tile.getAttribute('href'))).toEqual(['#why', '#what-we-build', '#team', '#organized'])
    for (const tile of tiles) {
      const id = tile.getAttribute('href')!.slice(1)
      expect(container.querySelector(`section#${id}`)).not.toBeNull()
    }
  })

  it('renders the Why section', () => {
    render(<AboutPage />)
    const why = document.querySelector('section#why')!
    expect(why.querySelector('h2')).toHaveTextContent('The same law, encoded again and again')
    expect(screen.getByText(/Governments write law as prose/i)).toBeInTheDocument()
    // Today and with open rules: the same four kinds of system in each.
    const lists = [...why.querySelectorAll('ul')]
    expect(lists).toHaveLength(2)
    for (const list of lists) expect(list.querySelectorAll('li')).toHaveLength(4)
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'With open rules' })).toBeInTheDocument()
  })

  it('renders the what-we-build cards', () => {
    render(<AboutPage />)
    expect(screen.getByRole('heading', { name: /what we build/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'The Axiom App' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'RuleSpec' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'The Encoder' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Validation' })).toBeInTheDocument()
  })

  it('shows four demos as static posters, each linked to its own demo', () => {
    // Regression: the live gallery iframe (7 nested app documents)
    // crash-looped mobile Safari, so the page holds posters only.
    const { container } = render(<AboutPage />)
    expect(container.querySelector('iframe')).toBeNull()
    const cards = [...container.querySelectorAll<HTMLAnchorElement>('a.about-demo')]
    expect(cards.map((card) => card.getAttribute('href'))).toEqual(USERS.map((user) => user.href))
    for (const [i, card] of cards.entries()) {
      const id = card.getAttribute('href')!.split('=')[1]
      expect(card.querySelector('img')).toHaveAttribute('src', `/demo-posters/${id}.png`)
      expect(existsSync(`public/demo-posters/${id}.png`)).toBe(true)
      // The card's title is the one the homepage's story names.
      expect(card).toHaveTextContent(USERS[i].demo)
    }
    expect(screen.getByRole('link', { name: /open the demo gallery/i })).toHaveAttribute('href', '/demos')
    // The workflow checker takes either state.
    expect(cards[1]).toHaveTextContent('for Colorado (10 CCR 2506-1) or New York (OTDA SNAP Source Book §4)')
  })

  // /verify counts the US amounts with no citation of their own, the
  // encoder's manifest names the source citation only, and the simulator
  // left the Enhanced CPS in July 2026.
  it('keeps what we build to what we do today', () => {
    const { container } = render(<AboutPage />)
    const text = container.textContent ?? ''
    expect(text).toContain('Every rule names its source; rule versions carry effective dates where the source gives one.')
    expect(text).not.toMatch(/every value cites/i)
    expect(text).toContain('leaves a signed manifest naming the source citation for each encoding it applies.')
    expect(text).not.toMatch(/and the model for each encoding/)
    expect(text).toContain('Run federal and state reforms on data that represents the US population, and see what they change.')
    expect(text).not.toMatch(/Enhanced CPS/)
  })

  it('links what we build to the roadmap', () => {
    render(<AboutPage />)
    const build = document.querySelector('section#what-we-build')!
    const link = within(build as HTMLElement).getByRole('link', { name: 'View the roadmap' })
    expect(link).toHaveAttribute('href', '/roadmap')
  })

  it('leaves how we verify to the validation page', () => {
    const { container } = render(<AboutPage />)
    expect(screen.queryByRole('heading', { name: /how we verify/i })).toBeNull()
    expect(container.textContent).not.toMatch(/SOUTHMOD|TAXSIM|quality-control/)
    expect(screen.getByRole('link', { name: /see how we validate/i })).toHaveAttribute('href', '/validation')
  })

  it('renders the founding-team band with each title', () => {
    render(<AboutPage />)
    expect(screen.getByRole('heading', { name: /founding team/i })).toBeInTheDocument()
    for (const name of ['Max Ghenis', 'Ariel Kennan', 'Pavel Makarchuk']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument()
    }
    expect(screen.getByText('Director of Product')).toBeInTheDocument()
    expect(screen.queryByText('Product Lead')).toBeNull()
  })

  it('links to the careers page from the hiring notice', () => {
    render(<AboutPage />)
    expect(screen.getByText(/we.re hiring/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /see open roles/i })).toHaveAttribute('href', '/careers')
  })

  it('gives each link its own name', () => {
    render(<AboutPage />)
    const names = screen.getAllByRole('link').map((link) => link.textContent?.trim())
    expect(names.filter((name) => name === 'Explore')).toHaveLength(0)
    expect(screen.getByRole('link', { name: /open the axiom app/i })).toHaveAttribute('href', '/axiom')
    expect(screen.getByRole('link', { name: /read the docs/i })).toHaveAttribute('href', '/docs')
    expect(screen.getByRole('link', { name: /see how we validate/i })).toHaveAttribute('href', '/validation')
    expect(screen.getByRole('link', { name: /see the roadmap/i })).toHaveAttribute('href', '/roadmap')
  })

  it('links to the team page', () => {
    render(<AboutPage />)
    expect(screen.getByText(/meet the team/i).closest('a')).toHaveAttribute('href', '/team')
  })

  it('renders the get-in-touch section with the contact address', () => {
    render(<AboutPage />)
    expect(screen.getByRole('heading', { name: /get in touch/i })).toBeInTheDocument()
    expect(screen.getByText('hello@axiom.org')).toBeInTheDocument()
    expect(document.querySelector('section#contact')!.textContent).not.toMatch(/We read everything/)
  })

  // The page names PolicyEngine as a fellow sponsored project, so it says
  // who leads both.
  it('says who leads both organizations where it names PolicyEngine', () => {
    render(<AboutPage />)
    const organized = document.querySelector('section#organized')!
    expect(organized.textContent).toContain('which also sponsors PolicyEngine. Max Ghenis is CEO of both Axiom and PolicyEngine, which he co-founded.')
  })

  it('links Get updates to the subscription form', () => {
    render(<AboutPage />)
    const link = screen.getByRole('link', { name: 'Get updates' })
    expect(link).toHaveAttribute('href', UPDATES_URL)
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('links out to the GitHub org', () => {
    render(<AboutPage />)
    const link = screen.getByRole('link', { name: /browse the code on github/i })
    expect(link).toHaveAttribute('href', 'https://github.com/TheAxiomFoundation')
    expect(link).toHaveAttribute('target', '_blank')
  })
})
