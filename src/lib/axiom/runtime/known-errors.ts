export interface KnownError {
  file: string;
  text: string;
  issue: string;
  /** What the issue is about. It goes into the name of the link, which tells
   *  the links of two notes on one file apart. */
  about?: string;
  /** The rules whose value is wrong. */
  rules: readonly string[];
}

/** Notes that a page shows beside the results of a file. None today. */
export const KNOWN_ERRORS: readonly KnownError[] = [];

export function knownErrorsAmong(ids: readonly string[], notes = KNOWN_ERRORS): KnownError[] {
  const files = new Set(ids.map((id) => id.split("#")[0]));
  return notes.filter(({ file }) => files.has(file));
}
