/**
 * The name of a bare number directly under a doc type (us/statute/26,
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

export function topLevelLabel(jurisdiction: string, docType: string, segment: string): string {
  return /^\d/.test(segment) && Object.hasOwn(HAS_TITLES, docType) && HAS_TITLES[docType]!.has(jurisdiction)
    ? `Title ${segment}`
    : segment;
}
