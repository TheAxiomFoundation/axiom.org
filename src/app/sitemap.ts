import type { MetadataRoute } from "next";
import { getRoles } from "@/lib/ashby";
import { DataUnavailableError } from "@/lib/data-unavailable";
import { getBlogPosts } from "@/lib/ghost";
import { supabaseCorpus } from "@/lib/supabase";
import { AXIOM_SITEMAP_CHUNKS } from "@/lib/sitemap-config";
import { AXIOM_APP_URL, SITE_URL } from "@/lib/urls";

/**
 * Sitemap pagination for the Axiom.
 *
 * Each rule URL is addressed at its atomic ``citation_path`` — the
 * same atomic grammar the viewer uses. The axiom is large enough
 * that a ``count('exact')`` scan of ``corpus.current_provisions`` regularly hits
 * statement-timeout, so we skip the count and pre-declare a
 * generous upper bound of chunks. Empty tail chunks render as
 * empty sitemaps, which Google tolerates.
 *
 * ``CHUNK_SIZE`` is capped at the Supabase default
 * ``max_rows`` so each sitemap is a single round-trip.
 */

const CHUNK_SIZE = 1000;

// The corpus-backed sitemap queries can exceed Vercel's static-page
// generation timeout when every chunk is pre-rendered during build.
// Keep sitemap XML generated on demand so deploys do not depend on a
// full corpus scan completing inside the build worker.
export const dynamic = "force-dynamic";

/**
 * Upper bound on paginated sitemap chunks. Each chunk is a
 * build-time Supabase query so leaving a lot of empty chunks just
 * wastes build time. Grow when the ingested corpus visibly exceeds
 * ``AXIOM_SITEMAP_CHUNKS * CHUNK_SIZE``. The count RPC isn't indexable cheaply
 * so we keep this static rather than auto-sized.
 */
export function generateSitemaps(): { id: number }[] {
  return Array.from({ length: AXIOM_SITEMAP_CHUNKS }, (_, id) => ({ id }));
}

const STATIC_ENTRIES: MetadataRoute.Sitemap = [
  {
    url: `${SITE_URL}/`,
    priority: 1.0,
    changeFrequency: "weekly",
  },
  {
    url: AXIOM_APP_URL,
    priority: 0.9,
    changeFrequency: "daily",
  },
  {
    url: `${SITE_URL}/about`,
    priority: 0.5,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/team`,
    priority: 0.5,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/careers`,
    priority: 0.6,
    changeFrequency: "weekly",
  },
  {
    url: `${SITE_URL}/work-with-us`,
    priority: 0.6,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/roadmap`,
    priority: 0.6,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/blog`,
    priority: 0.6,
    changeFrequency: "weekly",
  },
  {
    url: `${SITE_URL}/coverage`,
    priority: 0.6,
    changeFrequency: "weekly",
  },
  {
    url: `${SITE_URL}/slides`,
    priority: 0.4,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/demos`,
    priority: 0.6,
    changeFrequency: "weekly",
  },
  {
    url: `${SITE_URL}/validation`,
    priority: 0.6,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/citations`,
    priority: 0.5,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/contact`,
    priority: 0.4,
    changeFrequency: "yearly",
  },
  {
    url: `${SITE_URL}/format`,
    priority: 0.5,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/stack`,
    priority: 0.5,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/docs`,
    priority: 0.5,
    changeFrequency: "monthly",
  },
  {
    url: `${SITE_URL}/encoder`,
    priority: 0.6,
    changeFrequency: "weekly",
  },
  {
    url: `${SITE_URL}/privacy`,
    priority: 0.2,
    changeFrequency: "yearly",
  },
];

/** A timestamp as a Date, or undefined when it is missing or unreadable. */
function dateOf(iso: string | null): Date | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * The marketing pages, the open roles and the blog posts: everything in
 * the first sitemap that is not a provision.
 *
 * Roles come from Ashby and posts from Ghost, each read through its own
 * cached reader. When either does not answer, its pages are left out of
 * this response and the rest of the sitemap is still served: one outage
 * there should not take the pages and provisions listed beside them out
 * of the sitemap too. A role that Ashby shares by direct link only stays
 * out, as its page is marked noindex.
 */
async function siteEntries(): Promise<MetadataRoute.Sitemap> {
  const [roles, posts] = await Promise.all([getRoles(), getBlogPosts()]);
  const roleEntries: MetadataRoute.Sitemap = (roles ?? [])
    .filter((role) => role.listed)
    .map((role) => ({
      url: `${SITE_URL}/careers/${role.slug}`,
      lastModified: dateOf(role.publishedAt),
      changeFrequency: "weekly" as const,
      priority: 0.6,
    }));
  const postEntries: MetadataRoute.Sitemap = posts.map((post) => ({
    url: `${SITE_URL}/blog/${post.slug}`,
    lastModified: dateOf(post.publishedAt),
    changeFrequency: "monthly" as const,
    priority: 0.5,
  }));
  return [...STATIC_ENTRIES, ...roleEntries, ...postEntries];
}

export default async function sitemap({
  id,
}: {
  id: number | string;
}): Promise<MetadataRoute.Sitemap> {
  // Next 16 passes ``id`` as a string; coerce defensively so the
  // offset math doesn't collapse to NaN.
  const chunk = typeof id === "number" ? id : Number.parseInt(id, 10);
  const safeChunk = Number.isFinite(chunk) ? chunk : 0;
  const offset = safeChunk * CHUNK_SIZE;
  const { data, error } = await supabaseCorpus
    .from("current_provisions")
    .select("citation_path, updated_at, has_rulespec")
    .not("citation_path", "is", null)
    .order("citation_path", { ascending: true })
    .range(offset, offset + CHUNK_SIZE - 1);

  // An error status makes a crawler ask again and keep what it has. A short
  // or empty sitemap would tell it that the addresses are gone.
  if (error || !data) {
    throw new DataUnavailableError("The sitemap's provisions did not load.", {
      cause: error,
    });
  }
  if (data.length === 0) {
    return safeChunk === 0 ? siteEntries() : [];
  }

  const ruleEntries: MetadataRoute.Sitemap = data
    .filter((row): row is { citation_path: string; updated_at: string; has_rulespec: boolean } =>
      Boolean(row.citation_path)
    )
    .map((row) => ({
      url: `${AXIOM_APP_URL}/${row.citation_path}`,
      lastModified: row.updated_at ? new Date(row.updated_at) : undefined,
      changeFrequency: "monthly" as const,
      // Encoded rules are higher-value destinations — give the crawler
      // a priority hint so freshly-encoded rules surface faster.
      priority: row.has_rulespec ? 0.8 : 0.6,
    }));

  return safeChunk === 0
    ? [...(await siteEntries()), ...ruleEntries]
    : ruleEntries;
}
