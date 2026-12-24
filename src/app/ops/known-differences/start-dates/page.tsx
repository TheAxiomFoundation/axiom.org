import type { Metadata } from "next";
import { StartDatesPage } from "@/components/ops/start-dates-page";
import { START_DATES_HREF, startDates } from "@/lib/axiom/start-dates";
import { SITE_URL } from "@/lib/urls";

export const metadata: Metadata = {
  title: "Start dates without a source: known differences from the law - Axiom Foundation",
  description: "Which rules start on a date that their own source does not state, and what that does to an answer.",
  alternates: { canonical: `${SITE_URL}${START_DATES_HREF}` },
  // Internal dashboard — never index.
  robots: { index: false, follow: false },
};

/** Start dates that a rule's own source does not state (/ops/known-differences/start-dates). */
export default function OpsStartDatesPage() {
  return <StartDatesPage list={startDates} />;
}
