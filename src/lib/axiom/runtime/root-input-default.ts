import { RUNTIME_DEFAULT_MONTH } from "./run-period";

/** The default fields from the runtime's list of a file's inputs. */
export type RootInputDefault = {
  dtype: string;
  /** Left out for an input without a default, marked `required` or `no_default`. */
  default?: string | number | boolean;
  /** A blank can count differently in these years, inclusive at both ends. */
  default_when_unmentioned?: true | 0;
  default_when_unmentioned_from?: number;
  default_when_unmentioned_until?: number;
  required?: boolean;
  no_default?: boolean;
};

/** The year a file's run computes. A blank month is the runtime's own one. */
export function rootInputYear(period?: string | null): number {
  return Number((period ?? RUNTIME_DEFAULT_MONTH).slice(0, 4));
}

/** Without a year, return the ordinary default for catalog comparisons. */
export function settledRootDefault(slot: RootInputDefault, year?: number): RootInputDefault["default"] {
  if (slot.required || slot.no_default || slot.default == null) return undefined;
  // A conditional 0 depends on other answers in ways the catalog doesn't describe.
  if (slot.dtype === "bool") {
    const { default_when_unmentioned_from: first, default_when_unmentioned_until: last } = slot;
    if (slot.default_when_unmentioned === true && year !== undefined &&
      (first == null || year >= first) && (last == null || year <= last)) return true;
    return Boolean(slot.default);
  }
  if (slot.dtype === "integer" || slot.dtype === "decimal") return Number(slot.default) || 0;
  return slot.default;
}
