import { render, screen } from '@testing-library/react'

// The page as it stands if the form's link is ever taken out of src/lib/launch.ts.
vi.mock('@/lib/launch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/launch')>()),
  CONTACT_FORM_URL: '',
}))

describe('the contact page with no Google Form set', () => {
  it('falls back to the form that opens the mail client', async () => {
    const { default: ContactPage } = await import('./page')
    render(<ContactPage />)
    expect(screen.queryByTitle('Contact form')).not.toBeInTheDocument()
    expect(screen.getByLabelText(/name/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /send message/i })).toBeInTheDocument()
  })

  it('keeps Google Forms off the privacy page', async () => {
    const { default: PrivacyPage } = await import('../privacy/page')
    render(<PrivacyPage />)
    expect(screen.queryByText(/google forms/i)).not.toBeInTheDocument()
  })
})
