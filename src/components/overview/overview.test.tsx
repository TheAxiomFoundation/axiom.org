import { fireEvent, render, screen } from '@testing-library/react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'

import OverviewPage, { metadata } from '@/app/overview/page'
import { WhatWeEnable } from '@/components/overview/what-we-enable'
import { SubscribeLink } from '@/components/overview/subscribe-link'
import {
  AUDIENCES,
  LICENSE_LINKS,
  OVERVIEW_PDF_PATH,
  SUBSCRIBE_URL,
  WHAT_WE_DO,
} from '@/components/overview/overview-content'

describe('Overview page', () => {
  it('titles the page for the organization and keeps the tagline underneath', () => {
    render(<OverviewPage />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /the axiom foundation overview/i,
    )
    expect(screen.getByText(/computable law for all/i)).toBeInTheDocument()
    expect(
      screen.getAllByRole('link', { name: /open the axiom app/i }).length,
    ).toBeGreaterThan(0)
    expect(screen.getByTestId('overview-pdf-link')).toHaveAttribute(
      'href',
      OVERVIEW_PDF_PATH,
    )
  })

  it('labels the three what-we-do cards Encode, Verify, and Publish', () => {
    render(<OverviewPage />)
    expect(WHAT_WE_DO.map((card) => card.label)).toEqual([
      'Encode',
      'Verify',
      'Publish',
    ])
    for (const card of WHAT_WE_DO) {
      expect(screen.getByText(card.label)).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: card.title }),
      ).toBeInTheDocument()
    }
  })

  it('reprises the download button instead of a trailing download sentence', () => {
    render(<OverviewPage />)
    const pdfLinks = screen
      .getAllByRole('link', { name: /download 1-page pdf/i })
      .map((link) => link.getAttribute('href'))
    expect(pdfLinks).toEqual([OVERVIEW_PDF_PATH, OVERVIEW_PDF_PATH])
    expect(
      screen.queryByRole('link', { name: /download this overview as a pdf/i }),
    ).not.toBeInTheDocument()
  })

  it('points at the team rather than citing years of experience', () => {
    render(<OverviewPage />)
    expect(screen.getByRole('link', { name: /meet the team/i })).toHaveAttribute(
      'href',
      '/team',
    )
    expect(screen.queryByText(/six years/i)).not.toBeInTheDocument()
  })

  it('states both licences under what we do, linked rather than asserted', () => {
    render(<OverviewPage />)
    // The split is the point: encodings and code carry different licences,
    // and the PDF makes the same claim — they must not drift apart.
    expect(screen.getByRole('link', { name: /^cc0 1\.0$/i })).toHaveAttribute(
      'href',
      LICENSE_LINKS.encodings,
    )
    expect(screen.getByRole('link', { name: /^mit$/i })).toHaveAttribute(
      'href',
      LICENSE_LINKS.code,
    )
  })

  // The rulespec-* repos moved from CC BY 4.0 to CC0 1.0 on 2026-11-25. The
  // page, its link and the PDF print source must all say CC0, and none may
  // keep the old attribution condition for the encodings.
  it('dedicates the encodings under CC0 1.0 on the page and in the PDF', () => {
    expect(LICENSE_LINKS.encodings).toBe(
      'https://creativecommons.org/publicdomain/zero/1.0/',
    )
    const { container } = render(<OverviewPage />)
    const page = container.textContent ?? ''
    expect(page).toMatch(/encodings to the public domain under CC0 1\.0/)
    // Each rulespec repo's incidental tooling stays Apache-2.0, so the MIT
    // claim names its four projects instead of "our software".
    expect(page).toMatch(/engine, encoder, oracles, and site under MIT/)
    expect(page).toMatch(/keep its copyright and permission notices/)
    expect(page).not.toMatch(/cc by|attribution|our software/i)

    const html = readFileSync(
      join(process.cwd(), 'pdf/overview/axiom-overview.html'),
      'utf8',
    ).replace(/<!--[\s\S]*?-->/g, '')
    expect(html).toMatch(/encodings to the public domain under CC0 1\.0/)
    expect(html).toMatch(/engine, encoder, oracles, and site under MIT/)
    expect(html).not.toMatch(/cc by|attribution|our software/i)
  })

  // The download button promises one page (pdf/overview/README.md). The text
  // of the rendered PDF is compressed, so the render step checks it with
  // pdftotext; this guards the page count of the copy we publish.
  it('publishes a one-page overview PDF', () => {
    const pdf = readFileSync(
      join(process.cwd(), 'public/Axiom-Foundation-Overview.pdf'),
    ).toString('latin1')
    expect(pdf.match(/\/Type \/Pages\b[\s\S]{0,200}?\/Count (\d+)/)?.[1]).toBe('1')
  })

  // The tests above read the print source; the download is a separate file.
  // pdf/overview/published-pdf.json pins the pair, so a stale PDF (say, the
  // CC BY version) can't ship behind updated HTML. See pdf/overview/README.md.
  it('publishes the PDF rendered from the current print source', () => {
    const sha = (path: string) =>
      createHash('sha256').update(readFileSync(join(process.cwd(), path))).digest('hex')
    const stamp = JSON.parse(
      readFileSync(join(process.cwd(), 'pdf/overview/published-pdf.json'), 'utf8'),
    )
    expect({
      html: sha('pdf/overview/axiom-overview.html'),
      pdf: sha('public/Axiom-Foundation-Overview.pdf'),
    }).toEqual({ html: stamp.html, pdf: stamp.pdf })
  })

  it('anchors the sections the PDF links back to', () => {
    const { container } = render(<OverviewPage />)
    expect(container.querySelector('#what-we-do')).toBeInTheDocument()
    expect(container.querySelector('#what-we-enable')).toBeInTheDocument()
    expect(container.querySelector('#get-involved')).toBeInTheDocument()
  })

  it('shows one audience at a time and switches on click', () => {
    render(<WhatWeEnable />)

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(AUDIENCES.length)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')

    // Panels are queried by id rather than by role: `getAllByRole('tabpanel')`
    // skips the hidden ones, and the point of this test is that exactly one is
    // shown while the rest stay mounted for in-page search.
    const panelFor = (id: string) =>
      document.querySelector(`[role="tabpanel"][id$="-panel-${id}"]`)

    expect(panelFor('government')).not.toHaveAttribute('hidden')
    expect(panelFor('ai-labs')).toHaveAttribute('hidden')

    fireEvent.click(screen.getByRole('tab', { name: /ai labs/i }))

    expect(screen.getByRole('tab', { name: /ai labs/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(tabs[0]).toHaveAttribute('aria-selected', 'false')
    expect(panelFor('ai-labs')).not.toHaveAttribute('hidden')
    expect(panelFor('government')).toHaveAttribute('hidden')
    // Still mounted, just hidden — the copy stays findable and printable.
    expect(panelFor('government')).toHaveTextContent(/stop paying to re-implement/i)
  })

  it('moves between audiences with the arrow keys and wraps at the ends', () => {
    render(<WhatWeEnable />)
    const tablist = screen.getByRole('tablist')

    fireEvent.keyDown(tablist, { key: 'ArrowLeft' })
    expect(screen.getAllByRole('tab')[AUDIENCES.length - 1]).toHaveAttribute(
      'aria-selected',
      'true',
    )

    fireEvent.keyDown(tablist, { key: 'ArrowRight' })
    expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(tablist, { key: 'End' })
    expect(screen.getAllByRole('tab')[AUDIENCES.length - 1]).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('sends the subscribe CTA to the Mailchimp list the axiom.org nav uses', () => {
    render(<SubscribeLink />)
    const link = screen.getByTestId('subscribe-link')
    expect(link).toHaveAttribute('href', SUBSCRIBE_URL)
    expect(SUBSCRIBE_URL).toContain('list-manage.com/subscribe')
    // Opens off-site, so it needs the tab-nabbing guard.
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })
})

describe('Overview share card', () => {
  // A page-level openGraph replaces the root layout's wholesale, so the
  // block restates type, url, site name and the brand card.
  it('sets a complete openGraph and leaves twitter to the layout', () => {
    expect(metadata.openGraph).toEqual({
      type: 'website',
      url: './',
      siteName: 'Axiom Foundation',
      title: 'The Axiom Foundation — overview',
      description:
        "Open, cited, executable encodings of the world's rules, starting with tax and benefit policy.",
      images: ['/og-image.png'],
    })
    expect(metadata).not.toHaveProperty('twitter')
  })
})
