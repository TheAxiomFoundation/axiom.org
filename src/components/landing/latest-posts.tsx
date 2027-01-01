import Link from "@/components/link";
import { getBlogPosts } from "@/lib/ghost";
import { BLOG_HEADLINES_SAVED } from "@/lib/launch";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : dateFormat.format(date);
}

export type Headline = { slug: string; title: string; publishedAt: string | null };

/**
 * The blog's newest headlines, each a link to its post, for the blog
 * piece of the homepage's news section.
 */
export function BlogHeadlines({ posts }: { posts: Headline[] }) {
  return (
    <div className="news-latest" data-testid="latest-posts">
      <p className="news-piece-label m-0">Latest posts</p>
      <ol className="news-headlines m-0 list-none p-0">
        {posts.map((post) => {
          const date = formatDate(post.publishedAt);
          return (
            <li key={post.slug}>
              {date && (
                <time dateTime={post.publishedAt!} className="news-latest-meta block">
                  {date}
                </time>
              )}
              <Link href={`/blog/${post.slug}`} className="news-headline">
                {post.title}
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * The three newest blog posts. When the blog is unconfigured or returns
 * none, the saved headlines stand in.
 */
export async function LatestPosts() {
  const posts = (await getBlogPosts()).slice(0, 3);
  return <BlogHeadlines posts={posts.length > 0 ? posts : BLOG_HEADLINES_SAVED} />;
}
