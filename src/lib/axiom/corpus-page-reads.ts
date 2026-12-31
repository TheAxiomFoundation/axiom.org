/**
 * The corpus pages' database reads, cached per citation path (corpus-read.ts).
 * The route calls these instead of the direct reads. What they return is
 * the same, and a unit that could not be read is "unavailable" or throws a
 * DataUnavailableError: neither is ever cached.
 */

import {
  CORPUS_REVALIDATE_SECONDS,
  ENCODING_REVALIDATE_SECONDS,
  corpusRead,
} from "./corpus-read";
import { orUnavailable } from "@/lib/data-unavailable";
import { getBrowsePageData } from "./browse-page";
import {
  getSectionCorpusReads,
  getSectionEncodingReads,
  resolveSection,
  type SectionReadSources,
  type SectionResolution,
} from "./section-page";

/**
 * Which provision serves a path, null for no provision, or "unavailable"
 * when a read failed on the way: what it found then may be the wrong level
 * or lack subsections.
 */
export async function cachedResolveSection(
  segments: string[]
): Promise<SectionResolution | "unavailable" | null> {
  const result = await corpusRead(
    ["resolve", JSON.stringify(segments)],
    () => resolveSection(segments),
    { revalidate: CORPUS_REVALIDATE_SECONDS, jurisdiction: segments[0] }
  ).catch(orUnavailable);
  if (result === "unavailable" || result.degraded) return "unavailable";
  return result.value;
}

/**
 * One browse level. It lists encoding counts from the mirror, so it keeps
 * the mirror's period. "unavailable", a level that doesn't exist and a list
 * without its rule marks are never cached.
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
      cacheable: (value) =>
        value !== "unavailable" &&
        value !== null &&
        !("rulesUnavailable" in value && value.rulesUnavailable),
    }
  );
  // "No such level" counts only when every read answered.
  return result.value === null && result.degraded ? "unavailable" : result.value;
}

/** The section page's reads: corpus text for a day, encodings for an hour.
 *  A read that failed throws, so nothing incomplete is kept. */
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
