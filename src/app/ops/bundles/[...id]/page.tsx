import { permanentRedirect } from "next/navigation";
import { bundleCount, bundleHref } from "@/lib/axiom/program-bundles";

export const dynamic = "force-dynamic";

/** A bundle opens in the /ops "Program bundles" tab; its old address leads there. */
export default async function OpsBundleRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string[] }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const id = (await params).id.join("/");
  permanentRedirect(bundleHref(id, bundleCount((await searchParams)?.count)));
}
