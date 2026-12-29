import type { PackageQuestion, RuntimePackageDetail } from "./api";

/** The names under which a run takes an answer. */
export const INPUT_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,511}$/;

/** The questions of a package that a visitor can answer: with a text to show,
 *  and about an entity that the sample request holds an instance of, so that
 *  an answer reaches somebody. The first valid one counts where a name comes
 *  twice. The Run form and the route both read them here. */
export function questionsOf(
  pkg: Pick<RuntimePackageDetail, "entities" | "sample_request" | "questions"> | null | undefined,
): PackageQuestion[] {
  const household = (pkg?.sample_request as { household?: { entities?: Record<string, object | null> } } | null | undefined)?.household;
  return (pkg?.questions ?? []).filter(({ name, entity, ask }) =>
    INPUT_NAME_RE.test(name) &&
    typeof ask === "string" && ask.trim() !== "" &&
    (pkg?.entities ?? []).some((known) => known.entity === entity) &&
    Object.keys(household?.entities?.[entity] ?? {}).length > 0)
    .filter(({ name }, index, asked) => asked.findIndex((question) => question.name === name) === index);
}
