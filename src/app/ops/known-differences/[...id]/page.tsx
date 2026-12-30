import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { KnownDifferencesPage } from "@/components/ops/known-differences-page";
import { knownDifferenceIds, knownDifferences } from "@/lib/axiom/known-differences";
import { SITE_URL } from "@/lib/urls";

type Params = { params: Promise<{ id: string[] }> };

/** Built with the site: the lists are files, so the page needs no database. */
export const generateStaticParams = () => knownDifferenceIds().map((id) => ({ id: id.split("/") }));

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const list = knownDifferences((await params).id.join("/"));
  return {
    title: `${list ? `${list.program}: known differences from the law` : "Known differences from the law"} - Axiom Foundation`,
    description: "Where a program's result differs from the law, with example amounts and what to enter instead.",
    alternates: list ? { canonical: `${SITE_URL}/ops/known-differences/${list.id}` } : undefined,
    // Internal dashboard — never index.
    robots: { index: false, follow: false },
  };
}

/** A program's known differences from the law, by bundle id (/ops/known-differences/us-az/snap). */
export default async function OpsKnownDifferencesPage({ params }: Params) {
  const list = knownDifferences((await params).id.join("/"));
  if (!list) notFound();
  return <KnownDifferencesPage list={list} />;
}
