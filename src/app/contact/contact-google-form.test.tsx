import { render, screen } from '@testing-library/react'

const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSexample_-123/viewform'

// The page as it stands once the form's link is set in src/lib/launch.ts.
vi.mock('@/lib/launch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/launch')>()),
  CONTACT_FORM_URL: 'https://docs.google.com/forms/d/e/1FAIpQLSexample_-123/viewform',
}))

describe('the contact page with a Google Form set', () => {
  it('embeds the form in place of the email form', async () => {
    const { default: ContactPage } = await import('./page')
    render(<ContactPage />)
    expect(screen.getByTitle('Contact form')).toHaveAttribute('src', `${FORM}?embedded=true`)
    expect(screen.queryByRole('button', { name: /send message/i })).not.toBeInTheDocument()
    // The channels stay beside it.
    expect(screen.getByRole('link', { name: /get updates/i })).toBeInTheDocument()
  })

  it('has the privacy page name Google Forms', async () => {
    const { default: PrivacyPage } = await import('../privacy/page')
    render(<PrivacyPage />)
    expect(screen.getByText(/our contact form is a google form/i)).toBeInTheDocument()
    expect(screen.getByText(/google forms \(contact form\)/i)).toBeInTheDocument()
  })
})
