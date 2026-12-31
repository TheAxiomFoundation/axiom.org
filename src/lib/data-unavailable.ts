import type { SearchHit } from "@/lib/supabase";

/**
 * A read that failed, timed out or was skipped. It says nothing about what
 * the source holds, so it is thrown and never handed on as "no rows": the
 * caller then says that the data didn't load, answers 503, and keeps
 * nothing.
 */
export class DataUnavailableError extends Error {
  constructor(
    message = "The data is temporarily unavailable.",
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "DataUnavailableError";
  }
}

/** The full-text search failed. `headings` holds what the headings alone
 *  match: something to show, and never the whole answer. */
export class OnlyHeadingsError extends DataUnavailableError {
  readonly headings: SearchHit[];
  constructor(headings: SearchHit[], options?: ErrorOptions) {
    super("The search did not load.", options);
    this.headings = headings;
  }
}

/**
 * PostgREST's answer to `.single()` and `.maybeSingle()` when the rows are
 * not exactly one. That is an answer, not a failure.
 */
export function isNotOneRow(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "PGRST116"
  );
}

/**
 * Whether a list read sent its rows. No answer, an error, and a success
 * without an array (postgrest-js makes one of an empty answer) are failed
 * reads; an empty array is an answer.
 */
export function sentRows<T extends { data: unknown; error: unknown }>(
  result: T | null | undefined
): result is T & { data: unknown[] } {
  return Boolean(result) && !result!.error && Array.isArray(result!.data);
}

/** For `.catch()`: a failed read becomes "unavailable"; any other error goes on. */
export function orUnavailable(error: unknown): "unavailable" {
  if (error instanceof DataUnavailableError) return "unavailable";
  throw error;
}
