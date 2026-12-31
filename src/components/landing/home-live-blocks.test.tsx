import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))

const getCoverageData = vi.fn()
const getBlogPosts = vi.fn()
vi.mock('@/lib/axiom/coverage-page', () => ({ getCoverageData: () => getCoverageData() }))
vi.mock('@/lib/ghost', () => ({ getBlogPosts: () => getBlogPosts() }))

import { CountsNote, EncodingCounts, SourceCounts } from './stack-counts'
import { LatestPosts } from './latest-posts'
import { NewsSection } from './news-section'

const post = (n: number) => ({
  slug: `post-${n}`,
  title: `Post ${n}`,
  excerpt: `Excerpt ${n}`,
  publishedAt: `2026-12-0${n}T12:00:00.000Z`,
  featureImage: null,
  featureImageAlt: null,
  featureImageCaption: null,
  readingTime: 2,
})

beforeEach(() => {
  getCoverageData.mockReset()
  getBlogPosts.mockReset()
})

describe('corpus counts', () => {
  const totals = { jurisdictions: 58, documents: 6213, provisions: 688136, encodingFiles: 36004 }

  it('shows each layer its own totals and links to the breakdown', async () => {
    getCoverageData.mockResolvedValue({ totals, docTypeTotals: [], jurisdictions: [] })
    render(
      <>
        {await SourceCounts()}
        {await EncodingCounts()}
        {await CountsNote()}
      </>,
    )
    expect(screen.getByText('688,136')).toBeInTheDocument()
    expect(screen.getByText('6,213')).toBeInTheDocument()
    expect(screen.getByText('36,004')).toBeInTheDocument()
    expect(screen.getByText(/counted from the live corpus across 58 jurisdictions/i)).toBeInTheDocument()
    expect(screen.getByText(/see the breakdown/i).closest('a')).toHaveAttribute('href', '/coverage')
  })

  it('renders nothing when the corpus is unreachable', async () => {
    getCoverageData.mockResolvedValue(null)
    expect(await SourceCounts()).toBeNull()
    expect(await EncodingCounts()).toBeNull()
    expect(await CountsNote()).toBeNull()
  })
})

describe('LatestPosts', () => {
  it('lists the three newest posts with their dates', async () => {
    getBlogPosts.mockResolvedValue([post(4), post(3), post(2), post(1)])
    render(await LatestPosts())
    expect(screen.getAllByRole('listitem').map((li) => li.querySelector('a')!.textContent)).toEqual([
      'Post 4',
      'Post 3',
      'Post 2',
    ])
    expect(screen.getByText('December 4, 2026')).toBeInTheDocument()
    expect(screen.getByText('Post 4').closest('a')).toHaveAttribute('href', '/blog/post-4')
  })

  it('shows the saved headlines when the blog has no posts', async () => {
    getBlogPosts.mockResolvedValue([])
    render(await LatestPosts())
    const links = within(screen.getByTestId('latest-posts')).getAllByRole('link')
    expect(links).toHaveLength(3)
    expect(links[1]).toHaveAttribute('href', '/blog/pbif-spring-2026-cohort')
  })

  it('sits in the blog piece, beside the newsletter piece, each with its own actions', async () => {
    getBlogPosts.mockResolvedValue([post(2), post(1)])
    render(<NewsSection posts={await LatestPosts()} />)
    const [letter, blog] = screen.getAllByRole('heading', { level: 3 }).map((h) => h.parentElement!)
    expect(letter).toHaveTextContent(/for all/i)
    expect(letter.querySelector('a.btn-primary')).toHaveAttribute('href', expect.stringContaining('list-manage.com/subscribe'))
    expect(letter).toHaveTextContent(/all editions/i)
    expect(letter).not.toHaveTextContent(/post 2/i)
    expect(blog.querySelector('a.btn-primary')).toHaveAttribute('href', '/blog')
    expect(blog).toHaveTextContent(/post 2/i)
  })

  it('keeps the blog piece and its link when the blog has no posts', () => {
    render(<NewsSection />)
    expect(screen.getByRole('link', { name: /read the blog/i })).toHaveAttribute('href', '/blog')
    expect(screen.queryByText(/latest posts/i)).not.toBeInTheDocument()
  })
})
