import { render, screen } from '@testing-library/react'
import ContactPage, { metadata } from './page'

describe('ContactPage', () => {
  it('renders the header and the contact form in its frame', () => {
    render(<ContactPage />)
    expect(
      screen.getByRole('heading', { name: /get in touch/i }),
    ).toBeInTheDocument()
    const frame = screen.getByTitle('Contact form')
    expect(frame).toHaveAttribute(
      'src',
      expect.stringMatching(/^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/viewform\?embedded=true$/),
    )
    // The form that opened the visitor's mail client is gone.
    expect(screen.queryByRole('button', { name: /send message/i })).not.toBeInTheDocument()
  })

  it('lists the direct channels', () => {
    render(<ContactPage />)
    // The email address is in the channels and under the form's frame.
    for (const link of screen.getAllByRole('link', { name: /hello@axiom\.org/i })) {
      expect(link).toHaveAttribute('href', 'mailto:hello@axiom.org')
    }
    expect(
      screen.getByRole('link', { name: /axiom foundation/i }),
    ).toHaveAttribute(
      'href',
      'https://www.linkedin.com/company/axiomfoundation',
    )
    expect(
      screen.getByRole('link', { name: '@AxiomFdn' }),
    ).toHaveAttribute('href', 'https://x.com/AxiomFdn')
    expect(
      screen.getByRole('link', { name: '@axiom.org' }),
    ).toHaveAttribute('href', 'https://bsky.app/profile/axiom.org')
    expect(
      screen.getByRole('link', { name: /get updates/i }),
    ).toHaveAttribute('href', expect.stringContaining('list-manage.com'))
  })

  it('is indexable with a descriptive title', () => {
    expect(metadata.title).toMatch(/contact/i)
    expect(metadata.robots).toBeUndefined()
  })
})
