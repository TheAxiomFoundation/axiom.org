import { render, screen } from '@testing-library/react'
import { vi } from 'vitest'

const address = vi.hoisted(() => ({ query: '' }))
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(address.query),
}))

import { GalleryFrame } from '@/components/demos/demo-gallery'
import DemosPage, { metadata } from './page'

const show = (query = '') => {
  address.query = query
  return render(<DemosPage />)
}

describe('DemosPage', () => {
  it('renders the header and embeds the demo-shell gallery', () => {
    show()
    expect(
      screen.getByRole('heading', { name: /built on the open layer/i }),
    ).toBeInTheDocument()
    expect(screen.getByTitle('Axiom demo gallery')).toHaveAttribute(
      'src',
      'https://axiom-demo-shell.vercel.app/demos/',
    )
    // The full-screen link names axiom.org, not the shell's Vercel host.
    expect(
      screen.getByRole('link', { name: /open the gallery/i }),
    ).toHaveAttribute('href', 'https://axiom.org/demos/index.html')
    // Closing CTA still points into the app.
    expect(screen.getByText(/the axiom app/i).closest('a')).toHaveAttribute(
      'href',
      'https://axiom.org/app',
    )
    // Axiom local link rides below the gallery.
    expect(
      screen.getByRole('link', { name: /axiom local/i }),
    ).toHaveAttribute('href', 'https://axiom.org/local')
  })

  it('passes valid ?d= deep links through to the shell', () => {
    show('d=chatbot')
    expect(screen.getByTitle('Axiom demo gallery')).toHaveAttribute(
      'src',
      'https://axiom-demo-shell.vercel.app/demos/?d=chatbot',
    )
    expect(
      screen.getByRole('link', { name: /open the gallery/i }),
    ).toHaveAttribute('href', 'https://axiom.org/demos/index.html?d=chatbot')
  })

  it('maps legacy renamed ids onto their new demo', () => {
    show('d=finbot')
    expect(screen.getByTitle('Axiom demo gallery')).toHaveAttribute(
      'src',
      'https://axiom-demo-shell.vercel.app/demos/?d=chatbot',
    )
  })

  it.each([
    ['builder', "We've taken the form builder off the gallery for now."],
    ['guidance', "We've taken the guidance impact demo off the gallery for now."],
  ])('answers an old %s link with one sentence', (d, sentence) => {
    show(`d=${d}`)
    expect(screen.getByText(sentence)).toBeInTheDocument()
    expect(screen.getByTitle('Axiom demo gallery')).toHaveAttribute(
      'src',
      'https://axiom-demo-shell.vercel.app/demos/',
    )
  })

  it.each(['', 'd=snap', 'd=constructor'])('names no demo that is off the gallery for "%s"', (query) => {
    show(query)
    expect(screen.queryByText(/off the gallery/i)).not.toBeInTheDocument()
  })

  it('strips unknown ?d= values instead of forwarding them', () => {
    show('d=not-a-demo"><script>')
    expect(screen.getByTitle('Axiom demo gallery')).toHaveAttribute(
      'src',
      'https://axiom-demo-shell.vercel.app/demos/',
    )
  })

  it('opens the gallery itself when the address names two demos', () => {
    show('d=chatbot&d=snap')
    expect(screen.getByTitle('Axiom demo gallery')).toHaveAttribute(
      'src',
      'https://axiom-demo-shell.vercel.app/demos/',
    )
  })

  // The page is built once, so the HTML everybody gets does not know ?d= yet.
  it('keeps the frame empty until the address is read, with the link in place', () => {
    render(<GalleryFrame />)
    expect(screen.queryByTitle('Axiom demo gallery')).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /open the gallery/i }),
    ).toHaveAttribute('href', 'https://axiom.org/demos/index.html')
  })

  it('keeps the page metadata', () => {
    expect(metadata.title).toMatch(/live demos/i)
  })

  // The search snippet and intro describe the chatbot too. It is an OpenAI
  // model with tool access to the rules engine, and most of its headline
  // outputs carry no legal id (finbot-snap-demo catalog), so neither may say
  // the assistants are grounded in cited rules or that every demo shares
  // one encoding.
  it('describes the demos without overstating the chatbot', () => {
    const { container } = show()
    const text = `${String(metadata.description)} ${container.textContent ?? ''}`
    expect(text).not.toMatch(/grounded in cited rules/i)
    expect(text).not.toMatch(/every demo runs on the same/i)
    expect(text).not.toMatch(/\b(certified|verified|accurate|official)\b/i)
    expect(String(metadata.description)).toMatch(/tool access to the rules engine/i)
  })
})
