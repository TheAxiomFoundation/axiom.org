import type { Metadata } from "next";

/**
 * Site-wide share-card defaults. Next merges metadata per top-level
 * key, so a page that sets its own `openGraph` replaces the root
 * layout's block wholesale; pages that still want the brand defaults
 * import them from here instead of copying the literals.
 */

/** og:site_name: the root layout's, restated by every page that sets
 *  its own openGraph. */
export const SITE_NAME = "Axiom Foundation";

/** Official brand share card (axiom-brand png/social/og-paper-full.png,
 *  1200×630, w350 lockup on paper). Relative to metadataBase. */
export const DEFAULT_SHARE_IMAGE = "/og-image.png";

/**
 * A page's title and description, with a share card that carries them.
 *
 * A page that sets only `title` and `description` keeps the root layout's
 * openGraph block, so a link to it previews as "Axiom Foundation" with the
 * site-wide description, whatever page it is. Spread this into the page's
 * metadata and the preview names the page:
 *
 *   export const metadata: Metadata = {
 *     ...pageMetadata({ title: "Careers — Axiom Foundation", description: "…" }),
 *   };
 *
 * It restates what the layout's block would have supplied (type, url,
 * site name, brand image). Next fills the twitter tags from it.
 */
export function pageMetadata({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return {
    title,
    description,
    openGraph: {
      type: "website",
      url: "./",
      siteName: SITE_NAME,
      title,
      description,
      images: [DEFAULT_SHARE_IMAGE],
    },
  } satisfies Metadata;
}
