/**
 * The name of a number directly under a doc type (us/statute/26,
 * us-ma/statute/62) where the stored data gives no heading for it.
 *
 * "Title" only where the law's own first level is a Title. In Massachusetts,
 * Iowa or Hawaii the number is a chapter, and elsewhere it is whatever that
 * code calls it: the bare number is right in all of them. To add a
 * jurisdiction, check its code's own first level first.
 */
const HAS_TITLES: Record<string, ReadonlySet<string>> = {
  statute: new Set([
    "us",
    "us-ak", "us-al", "us-ar", "us-az", "us-co", "us-ct", "us-dc", "us-de",
    "us-ga", "us-id", "us-in", "us-la", "us-me", "us-ms", "us-mt", "us-nd",
    "us-nj", "us-oh", "us-ok", "us-pa", "us-ri", "us-sc", "us-sd", "us-tn",
    "us-ut", "us-va", "us-vt", "us-wa", "us-wy",
  ]),
  // The Code of Federal Regulations, the Delaware Administrative Code and
  // the Washington Administrative Code.
  regulation: new Set(["us", "us-de", "us-wa"]),
};

/** Colorado's Title 25.5, Indiana's 7.1, Virginia's 58.1. Elsewhere a number
 *  with a dot is a chapter or a section (Alaska's 43.20, Ohio's 5747.02). */
const DOTTED_TITLES = new Set(["us-co", "us-in", "us-va"]);

/** Whether a segment can number a Title: 26, 36a, Maine's 20-a. No statute
 *  has a hundred of them, so 5747 or 422 is a chapter. Longer numbers with a
 *  dash or a colon (68-2355, 47:32) are sections stored at this level. */
function numbersTitle(jurisdiction: string, docType: string, segment: string): boolean {
  if (DOTTED_TITLES.has(jurisdiction) && docType === "statute" && /^\d{1,2}\.\d{1,2}$/.test(segment)) return true;
  return docType === "statute" ? /^\d{1,2}(-?[a-z])?$/i.test(segment) : /^\d{1,3}$/.test(segment);
}

export function topLevelLabel(jurisdiction: string, docType: string, segment: string): string {
  return Object.hasOwn(HAS_TITLES, docType) && HAS_TITLES[docType]!.has(jurisdiction) && numbersTitle(jurisdiction, docType, segment)
    ? `Title ${segment}`
    : segment;
}
