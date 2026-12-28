/**
 * Which version of a runtime package the site asks the API for.
 *
 * The API can serve another version of a package beside the current one, to
 * callers that name it. AXIOM_RUNTIME_PACKAGE_VERSIONS names them for the whole
 * site, as `us-az/snap=2`, with commas between several. Unset, every request
 * goes out without a version, and the API answers with the current one.
 *
 * The package detail, its graph and a calculation have to come from one
 * version. The first two go by the setting. A calculation goes by the detail
 * that its request was made from (`atItsVersion`), because the two versions
 * don't take the same inputs.
 */

const ENTRY_RE = /^([a-z0-9-]{1,64}\/[a-z0-9-]{1,64})=([1-9][0-9]{0,3})$/;
const PACKAGE_PATH_RE = /^\/runtime\/packages\/([^/?#]+\/[^/?#]+?)(?:\/graph)?$/;

let reported: string | null = null;

/** By `jurisdiction/program_id`. An entry that can't be read names no version,
 *  and is reported once: the program then stays on its current version. */
export function namedPackageVersions(
  setting = process.env.AXIOM_RUNTIME_PACKAGE_VERSIONS ?? ""
): ReadonlyMap<string, string> {
  const versions = new Map<string, string>();
  const unread: string[] = [];
  for (const entry of setting.split(",").map((part) => part.trim()).filter(Boolean)) {
    const [, program, version] = ENTRY_RE.exec(entry) ?? [];
    if (program && version) versions.set(program, version);
    else unread.push(entry);
  }
  if (unread.length > 0 && reported !== setting) {
    reported = setting;
    console.warn(`AXIOM_RUNTIME_PACKAGE_VERSIONS: not read: ${unread.join(", ")}`);
  }
  return versions;
}

/** An API path as sent: a package's detail or graph gets the version that the
 *  setting names for it. Every other path stays as it is. */
export function versionedPath(path: string): string {
  const program = PACKAGE_PATH_RE.exec(path)?.[1];
  const version = program === undefined ? undefined : namedPackageVersions().get(program);
  return version === undefined ? path : `${path}?package_version=${version}`;
}

/** A package detail whose sample request names the version that the detail is
 *  of. Both run routes build their request from that sample. The API states the
 *  version for every version but the current one. */
export function atItsVersion<T extends { package_version?: string; sample_request?: unknown }>(detail: T): T {
  const { package_version: version, sample_request: sample } = detail;
  if (version === undefined || !sample || typeof sample !== "object") return detail;
  return { ...detail, sample_request: { ...sample, package_version: version } };
}

/** Whether an answer is of the version that its request names. An API that
 *  serves no other versions ignores the name and answers with the current one. */
export function answersItsVersion(request: unknown, answer: { package_version?: string }): boolean {
  const asked = (request as { package_version?: unknown } | null | undefined)?.package_version;
  return asked === undefined || answer.package_version === asked;
}
