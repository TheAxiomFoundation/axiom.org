import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

// The census strip and the blog list are async server components that
// read the corpus and Ghost. Each has its own test; here they render
// nothing, as they do when their source is unreachable.
vi.mock('@/components/landing/stack-counts', () => ({
  ProvisionsFigure: () => null,
  EncodingFilesFigure: () => null,
  JourneyCountsNote: () => null,
}))
vi.mock('@/components/landing/latest-posts', () => ({ LatestPosts: () => null }))

import Home from './page'

describe('Home page', () => {
  it('renders all landing sections', () => {
    render(<Home />)
    // Hero
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    // The gap
    expect(screen.getByRole('heading', { name: /law for the digital era/i })).toBeInTheDocument()
    // Encoder
    expect(screen.getByRole('heading', { name: /we encode the law once, in the open/i })).toBeInTheDocument()
    // RuleSpec, the graph, the newsletter
    expect(screen.getByRole('heading', { name: /one format\. four ways to use it/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /see a law as a graph/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /follow the work/i })).toBeInTheDocument()
    // Applications
    // The use-case cards gave way to the demo links on the story's last slide.
    expect(screen.queryByRole('heading', { name: /one encoding\. many places/i })).not.toBeInTheDocument()
    // Foundation
    expect(screen.getByRole('heading', { name: /put the rules to work/i })).toBeInTheDocument()
  })
})
