import { getRuntimePackage, type RuntimePackageDetail } from "./api";

/**
 * A package's details read anew, where they differ from the ones at hand;
 * null where they don't. A refusal can rest on a copy from before the package
 * changed, and is final only once this finds nothing new.
 */
export async function changedPackage(
  jurisdiction: string,
  programId: string,
  known: RuntimePackageDetail
): Promise<RuntimePackageDetail | null> {
  const current = await getRuntimePackage(jurisdiction, programId, { fresh: true });
  return current?.sample_request && JSON.stringify(current) !== JSON.stringify(known) ? current : null;
}
