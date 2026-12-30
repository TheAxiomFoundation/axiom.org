import { render, screen } from '@testing-library/react'
import { ContactFormEmbed, googleFormEmbedSrc } from './contact-form-embed'

const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSexample_-123/viewform'

describe('googleFormEmbedSrc', () => {
  it("turns the Send dialog's link into the embed address", () => {
    expect(googleFormEmbedSrc(FORM)).toBe(`${FORM}?embedded=true`)
    expect(googleFormEmbedSrc(`${FORM}?usp=sf_link`)).toBe(`${FORM}?embedded=true`)
  })

  it('refuses anything that is not a Google Form link', () => {
    for (const url of [
      '',
      'not a link',
      'https://forms.gle/abc123',
      'http://docs.google.com/forms/d/e/abc/viewform',
      'https://docs.google.com/document/d/abc/edit',
      'https://docs.google.com.example.org/forms/d/e/abc/viewform',
      'https://docs.google.com/forms/d/e/abc/formResponse',
    ]) {
      expect(googleFormEmbedSrc(url)).toBeNull()
    }
  })
})

describe('ContactFormEmbed', () => {
  it('frames the form, named, with two ways around a frame that fails', () => {
    render(<ContactFormEmbed src={`${FORM}?embedded=true`} formUrl={FORM} />)
    const frame = screen.getByTitle('Contact form')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('src', `${FORM}?embedded=true`)
    const open = screen.getByRole('link', { name: /open it in a new tab/i })
    expect(open).toHaveAttribute('href', FORM)
    expect(open).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'hello@axiom.org' })).toHaveAttribute(
      'href',
      'mailto:hello@axiom.org',
    )
  })
})
