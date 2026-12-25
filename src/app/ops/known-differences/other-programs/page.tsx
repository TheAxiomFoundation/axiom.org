import type { Metadata } from "next";
import { OtherDifferencesPage } from "@/components/ops/other-differences-page";
import { OTHER_DIFFERENCES_HREF, otherDifferences } from "@/lib/axiom/known-differences";
import { SITE_URL } from "@/lib/urls";

export const metadata: Metadata = {
  title: "Other programs: known differences from the law - Axiom Foundation",
  description: "Where a program's result differs from the law, for programs without a list of their own.",
  alternates: { canonical: `${SITE_URL}${OTHER_DIFFERENCES_HREF}` },
  // Internal dashboard — never index.
  robots: { index: false, follow: false },
};

/** Known differences of programs without a list of their own (/ops/known-differences/other-programs). */
export default function OpsOtherDifferencesPage() {
  return <OtherDifferencesPage {...otherDifferences} />;
}
