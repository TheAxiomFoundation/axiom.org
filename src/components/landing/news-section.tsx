import type { ReactNode } from "react";
import Link from "@/components/link";
import { ArrowRightIcon } from "@/components/icons";
import { NEWSLETTER, UPDATES_URL } from "@/lib/launch";
import { CtaArrow } from "./cta-link";
import { Reveal } from "./reveal";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

const OUT = { target: "_blank", rel: "noopener noreferrer" } as const;

/**
 * § V. Two ways to follow the work, each its own piece with its own
 * actions: For All, the monthly newsletter (subscribe, read the latest
 * edition, browse every edition), and the blog (its newest headlines, and
 * the way to all of them). `posts` is the blog's headline list
 * (LatestPosts), which renders nothing when the blog is unreachable; the
 * blog piece keeps its link either way.
 */
export function NewsSection({ posts }: { posts?: ReactNode } = {}) {
  return (
    <section id="news" className="relative z-1 py-18 px-8">
      <div className="max-w-[1180px] mx-auto">
        <Reveal className="text-center mb-12">
          <span className="kicker mb-6 inline-flex">
            <span className="kicker-mark">&sect;</span>
            V &middot; News and writing
          </span>
          <h2 className="heading-section m-0 mt-2">Follow the work</h2>
        </Reveal>

        <div className="news-pieces">
          <Reveal className="news-piece">
            <p className="news-piece-name m-0">{NEWSLETTER.name}</p>
            <h3 className="news-piece-title m-0">
              The monthly newsletter
            </h3>
            <p className="news-piece-body">
              We share the latest from our products, organization, and
              community.
            </p>

            <div className="news-latest">
              <p className="news-piece-label m-0">Latest editions</p>
              <ol className="news-headlines m-0 list-none p-0">
                {NEWSLETTER.editions.map((edition) => (
                  <li key={edition.number}>
                    <p className="news-latest-meta m-0">
                      {edition.number} &middot;{" "}
                      <time dateTime={edition.date}>
                        {dateFormat.format(new Date(edition.date))}
                      </time>
                    </p>
                    <a href={edition.url} {...OUT} className="news-headline">
                      {edition.title}
                    </a>
                  </li>
                ))}
              </ol>
            </div>

            <div className="news-piece-actions">
              <a href={UPDATES_URL} {...OUT} className="btn-primary">
                Subscribe to {NEWSLETTER.name}
                <ArrowRightIcon className="w-5 h-5" />
              </a>
              <a href={NEWSLETTER.archiveUrl} {...OUT} className="cta-link">
                All editions
                <CtaArrow />
              </a>
            </div>
          </Reveal>

          <Reveal className="news-piece" delay={0.06}>
            <p className="news-piece-name m-0">The blog</p>
            <h3 className="news-piece-title m-0">
              Announcements and longer pieces
            </h3>
            <p className="news-piece-body">
              We post our announcements here. We also write at length
              about how we encode the rules and how we check them.
            </p>

            {posts}

            <div className="news-piece-actions">
              <Link href="/blog" className="btn-primary">
                Read the blog
                <ArrowRightIcon className="w-5 h-5" />
              </Link>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
