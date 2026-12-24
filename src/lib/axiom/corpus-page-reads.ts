/**
 * The corpus pages' database reads, cached per citation path (corpus-read.ts).
 * The route calls these instead of the direct reads; what they return is
 * the same.
 */

import {
  CORPUS_REVALIDATE_SECONDS,
  ENCODING_REVALIDATE_SECONDS,
  corpusRead,
  type CorpusReadResult,
} from "./corpus-read";
import { getBrowsePageData } from "./browse-page";
import {
  getSectionCorpusReads,
  getSectionEncodingReads,
  resolveSection,
  type SectionReadSources,
  type SectionResolution,
} from "./section-page";

/** Which provision serves a path, or null for no provision. */
export function cachedResolveSection(
  segments: string[]
): Promise<CorpusReadResult<SectionResolution | null>> {
  return corpusRead(["resolve", JSON.stringify(segments)], () => resolveSection(segments), {
    revalidate: CORPUS_REVALIDATE_SECONDS,
    jurisdiction: segments[0],
  });
}

/**
 * One browse level. It lists encoding counts from the mirror, so it keeps
 * the mirror's period. "unavailable" is never cached.
 */
export async function cachedBrowsePageData(
  segments: string[],
  page: number,
  options: { allowDeep?: boolean } = {}
): ReturnType<typeof getBrowsePageData> {
  const result = await corpusRead(
    ["browse", JSON.stringify(segments), String(page), options.allowDeep ? "deep" : "level"],
    () => getBrowsePageData(segments, page, options),
    {
      revalidate: ENCODING_REVALIDATE_SECONDS,
      jurisdiction: segments[0],
      cacheable: (value) => value !== "unavailable",
    }
  );
  return result.value;
}

/** The section page's reads: corpus text for a day, encodings for an hour. */
export const CACHED_SECTION_READS: SectionReadSources = {
  corpus: async (resolution) =>
    (
      await corpusRead(
        ["section-corpus", resolution.citationPath],
        () => getSectionCorpusReads(resolution),
        { revalidate: CORPUS_REVALIDATE_SECONDS, jurisdiction: resolution.root.jurisdiction }
      )
    ).value,
  encoding: async (resolution) =>
    (
      await corpusRead(
        ["section-encoding", resolution.root.id, resolution.citationPath, resolution.requestedPath],
        () => getSectionEncodingReads(resolution),
        { revalidate: ENCODING_REVALIDATE_SECONDS, jurisdiction: resolution.root.jurisdiction }
      )
    ).value,
};
