import type { NavigationNodeRow } from "@/lib/axiom/navigation-index/types";

/**
 * A small corpus behind the site's own Supabase client: `fetch` answers the
 * PostgREST queries the pages send, from the rows below. A test makes a
 * read fail with `failWith`. Every law text and rule name is made up.
 */

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {
  current_provisions: [],
  current_navigation_nodes: [],
  rulespec_files: [],
  rule_citations: [],
  encoding_runs: [],
};

const sortKey = (path: string) =>
  path.replace(/\d+/g, (digits) => digits.padStart(8, "0"));

function node(path: string, label: string, hasChildren: boolean, parent?: string) {
  const parts = path.split("/");
  const row: NavigationNodeRow = {
    id: `nav:${parent ?? ""}:${path}`,
    jurisdiction: parts[0]!,
    doc_type: parts[1]!,
    path,
    parent_path: parent ?? (parts.length > 2 ? parts.slice(0, -1).join("/") : null),
    segment: parts.at(-1)!,
    label,
    sort_key: sortKey(path),
    depth: parts.length - 1,
    provision_id: null,
    citation_path: path,
    has_children: hasChildren,
    child_count: hasChildren ? 1 : 0,
    has_rulespec: false,
    encoded_descendant_count: 0,
    status: null,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };
  tables.current_navigation_nodes!.push(row as unknown as Row);
}

function provision(path: string, heading: string, body: string | null) {
  const [jurisdiction, docType] = path.split("/");
  tables.current_provisions!.push({
    id: `row:${path}`,
    jurisdiction,
    doc_type: docType,
    parent_id: null,
    level: path.split("/").length - 1,
    ordinal: null,
    heading,
    body,
    effective_date: null,
    repeal_date: null,
    source_url: null,
    source_path: null,
    citation_path: path,
    rulespec_path: null,
    has_rulespec: false,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  });
}

/** A provision with its place in the index. */
function section(path: string, heading: string, body: string | null, hasChildren = false) {
  provision(path, heading, body);
  node(path, heading, hasChildren);
}

/** A rule file: each rule's name and the source it cites. */
function yamlOf(names: Record<string, string>): string {
  return [
    "format: rulespec/v1",
    "rules:",
    ...Object.entries(names).flatMap(([name, source]) => [
      `  - name: ${name}`,
      "    kind: derived",
      `    source: ${source}`,
      "    versions:",
      "      - effective_from: '2026-01-01'",
      "        formula: '1'",
    ]),
  ].join("\n");
}

function rules(path: string, filePath: string, names: Record<string, string>) {
  tables.rulespec_files!.push({
    citation_path: path,
    file_path: filePath,
    raw_yaml: yamlOf(names),
  });
}

node("us/statute", "Statutes", true);
node("us/regulation", "Regulations", true);
node("us/guidance", "Guidance", true);
section("us/statute/26", "Title 26", null, true);
section("us/statute/26/31", "Section 31", "(a) First text of 31.\n(b) Second text of 31.");
section("us/statute/26/32", "Section 32", "(a) First text of 32.\n(b) Second text of 32.");
section("us/statute/26/33", "Section 33", "(a) First text of 33.\n(b) Second text of 33.");
// Its rules are in a stored run only.
section("us/statute/26/34", "Section 34", "(a) First text of 34.\n(b) Second text of 34.");
tables.encoding_runs!.push({
  id: "run-34",
  file_path: "statutes/26/34.yaml",
  rulespec_content: yamlOf({ zz_stored: "26 USC 34(a)" }),
});
// Stored runs that no page asks for: under another spelling of a page's
// path, and of a section stored in parts only.
for (const file of ["policies/irs/notice-1/page-1", "statutes/42/700"]) {
  tables.encoding_runs!.push({
    id: `run-${file}`,
    file_path: `${file}.yaml`,
    rulespec_content: yamlOf({ zz_unseen: "26 USC 1" }),
  });
}
// Where the index holds something under another spelling of a page's path.
section("us/guidance/irs/notice-2", "Notice 2", null, true);
for (const page of ["1", "2", "3", "4", "5", "6"]) {
  section(`us/guidance/irs/notice-2/page-${page}`, `Page ${page}`, `Words of notice 2, page ${page}.`);
}
const spelled = (page: string, names: Record<string, string>) =>
  rules(`us/policy/irs/notice-2/${page}`, `policies/irs/notice-2/${page}.yaml`, names);
spelled("page-1", { zz_spelled: "Notice 2" });
// Two files below that spelling, with one name.
spelled("page-2/a", { zz_amount: "page 2(a)" });
spelled("page-2/b", { zz_amount: "page 2(b)" });
// The page has a stored run of its own, or its parent has one.
spelled("page-3", { zz_other: "Notice 2" });
tables.encoding_runs!.push({
  id: "run-page-3",
  file_path: "guidance/irs/notice-2/page-3.yaml",
  rulespec_content: yamlOf({ zz_own_run: "Notice 2" }),
});
section("us/guidance/irs/notice-3", "Notice 3", null, true);
section("us/guidance/irs/notice-3/page-1", "Page 1", "Words of notice 3.");
rules("us/policy/irs/notice-3/page-1", "policies/irs/notice-3/page-1.yaml", {
  zz_other: "Notice 3",
});
tables.encoding_runs!.push({
  id: "run-notice-3",
  file_path: "guidance/irs/notice-3.yaml",
  rulespec_content: yamlOf({ zz_parent_run: "Notice 3" }),
});
// A parent with rules for another page, and a file for this one.
section("us/guidance/irs/notice-4", "Notice 4", null, true);
section("us/guidance/irs/notice-4/page-1", "Page 1", "Words of notice 4.");
rules("us/guidance/irs/notice-4", "guidance/irs/notice-4.yaml", { zz_page_two: "Notice 4, page 2" });
rules("us/policy/irs/notice-4/page-1", "policies/irs/notice-4/page-1.yaml", {
  zz_other: "Notice 4",
});
// A file whose number is the end of the number that its rule cites.
section("us/guidance/irs/7", "Notice 7", "Opening words of notice 7.");
section("us/guidance/irs/7/a", "Part a", "Words of notice 7 a.");
rules("us/policy/irs/7", "policies/irs/7.yaml", { zz_long_number: "7 USC 2017(a)" });
// A section number with a dash, and a file whose path has a hyphen.
section("us/statute/42/1396u\u20131", "Section 1396u", "(a) First text of 1396u.\n(b) Second text of 1396u.");
rules("us/statute/42/1396u-1", "statutes/42/1396u-1.yaml", { zz_dash: "42 USC 1396u\u20131(a)" });
// Files below without a rule, and a stored run.
section("us/statute/26/36", "Section 36", "(a) First text of 36.\n(b) Second text of 36.");
rules("us/statute/26/36/a", "statutes/26/36/a.yaml", {});
rules("us/statute/26/36/b", "statutes/26/36/b.yaml", {});
tables.encoding_runs!.push({
  id: "run-36",
  file_path: "statutes/26/36.yaml",
  rulespec_content: yamlOf({ zz_unasked: "26 USC 36(a)" }),
});
// A file, and an older stored run.
section("us/statute/26/37", "Section 37", "(a) First text of 37.\n(b) Second text of 37.");
rules("us/statute/26/37", "statutes/26/37.yaml", { zz_current: "26 USC 37(a)" });
tables.encoding_runs!.push({
  id: "run-37",
  file_path: "statutes/26/37.yaml",
  rulespec_content: yamlOf({ zz_outdated: "26 USC 37(a)" }),
});
// The provision names its rule file, which GitHub has, too.
section("us/statute/26/38", "Section 38", "(a) First text of 38.\n(b) Second text of 38.");
tables.current_provisions!.at(-1)!.rulespec_path = "policies/irs/credit.yaml";
rules("us/policy/irs/credit", "policies/irs/credit.yaml", { zz_linked: "26 USC 38(a)" });
// Its rules are in a file below it only.
section("us/statute/26/35", "Section 35", "(a) First text of 35.\n(b) Second text of 35.");
rules("us/statute/26/35/b", "statutes/26/35/b.yaml", { zz_below: "26 USC 35(b)" });
rules("us/statute/26/32", "statutes/26/32.yaml", {
  zz_credit: "26 USC 32(a)",
  zz_limit: "26 USC 32(b)",
});
section("us/statute/42", "Title 42", null, true);
section("us/statute/42/602", "Section 602", "Opening words of 602.");
section("us/statute/42/602/a", "Subsection a", "Words of 602 a.");
section("us/statute/42/602/a/1", "Paragraph 1", "Words of 602 a 1.");
section("us/statute/42/602/a/1/A", "Subparagraph A", "Words of 602 a 1 A.");
section("us/statute/42/602/a/1/B", "Subparagraph B", "Words of 602 a 1 B.");
// Stored in parts only: no row and no index entry for the section itself.
provision("us/statute/42/700/a", "Part a", "Words of 700 a.");
provision("us/statute/42/700/b", "Part b", "Words of 700 b.");
section("us/regulation/7", "Title 7", null, true);
node("us/regulation/7/273", "Part 273", true);
section("us/regulation/7/273/9", "273.9", "(a) First text of 273.9.\n(b) Second text of 273.9.");
section("us/regulation/7/273/10", "273.10", "Opening words of 273.10.");
section("us/regulation/7/273/10/a", "Paragraph a", "Words of 273.10 a.");
section("us/regulation/7/273/10/e", "Paragraph e", "Words of 273.10 e.");
rules("us/regulation/7/273/10", "regulations/7-cfr/273/10.yaml", {
  zz_income: "7 CFR 273.10(e)",
});
// A list without a row of its own; its sections sit under the part, too.
node("us/regulation/7/273/subpart-D", "Subpart D", true);
node("us/regulation/7/273/9", "273.9", false, "us/regulation/7/273/subpart-D");
node("us/regulation/7/273/10", "273.10", false, "us/regulation/7/273/subpart-D");
section("us/guidance/irs", "IRS", null, true);
section("us/guidance/irs/notice-1", "Notice 1", null, true);
section("us/guidance/irs/notice-1/page-1", "Page 1", "Words of page 1.");
section("us/guidance/irs/notice-1/page-2", "Page 2", "Words of page 2.");

// A title that stands twice in the corpus.
section("us/statute/90", "Title 90", null, true);
provision("us/statute/90", "Title 90", null);
section("us/statute/90/1", "Section 1", "Words of 90 1.");

/** The words of the law and the names of the rules, to look for on a page. */
export const LAW_TEXTS = tables.current_provisions!.flatMap((row) =>
  String(row.body ?? "")
    .split("\n")
    .map((line) => line.replace(/^\(\w\)\s*/, ""))
    .filter(Boolean)
);
export const RULE_NAMES = Array.from(
  new Set(
    [...tables.rulespec_files!, ...tables.encoding_runs!].flatMap((row) =>
      String(row.raw_yaml ?? row.rulespec_content).match(/\bzz_\w+/g) ?? []
    )
  )
);

/** Splits at the commas outside parentheses and quotes. */
function splitList(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let part = "";
  for (const char of list) {
    if (char === '"') quoted = !quoted;
    if (!quoted && char === "(") depth += 1;
    if (!quoted && char === ")") depth -= 1;
    if (char === "," && depth === 0 && !quoted) {
      parts.push(part);
      part = "";
    } else part += char;
  }
  return part ? [...parts, part] : parts;
}

const unquote = (value: string) =>
  value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, "$1") : value;

/** SQL's LIKE: `%` is any text, `_` any one character, and a backslash
 *  makes the next one literal. */
function like(text: string, pattern: string): boolean {
  const source = pattern.replace(/\\([\s\S])|([\s\S])/g, (_, literal, char) => {
    if (char === "%") return "[\\s\\S]*";
    if (char === "_") return "[\\s\\S]";
    return (literal ?? char).replace(/[^\w\s/]/g, "\\$&");
  });
  return new RegExp(`^${source}$`).test(text);
}

/** One filter, `<operator>.<value>`, on one column. */
function holds(row: Row, column: string, filter: string): boolean {
  const dot = filter.indexOf(".");
  const operator = filter.slice(0, dot);
  const value = filter.slice(dot + 1);
  const cell = row[column];
  switch (operator) {
    case "not":
      return !holds(row, column, value);
    case "is":
      return value === "null" ? cell == null : String(cell) === value;
    case "eq":
      return String(cell) === unquote(value);
    case "gt":
      return String(cell) > unquote(value);
    case "gte":
      return String(cell) >= unquote(value);
    case "lt":
      return String(cell) < unquote(value);
    case "in":
      return splitList(value.slice(1, -1)).map(unquote).includes(String(cell));
    case "ilike":
      return String(cell)
        .toLowerCase()
        .includes(unquote(value).replace(/^[*%]|[*%]$/g, "").toLowerCase());
    case "cs":
      return splitList(value.slice(1, -1))
        .map(unquote)
        .every((item) => Array.isArray(cell) && cell.includes(item));
    // The rule files' full-text column.
    case "fts":
      return value.split(" | ").some((word) => String(row.raw_yaml).includes(word));
    case "like":
      return like(String(cell), unquote(value).replace(/\*/g, "%"));
    default:
      throw new Error(`The corpus fake has no operator ${operator}.`);
  }
}

/** PostgREST's answer to a filter it cannot parse. */
class BadFilter extends Error {}

/** `or(...)`, `and(...)` or `<column>.<filter>`. */
function matches(row: Row, condition: string): boolean {
  const group = /^(and|or)\(([\s\S]*)\)$/.exec(condition);
  if (group) {
    const parts = splitList(group[2]!).map((part) => matches(row, part));
    return group[1] === "and" ? parts.every(Boolean) : parts.some(Boolean);
  }
  const [, column, filter, value] =
    /^(\w+)\.((?:not\.)?\w+\.([\s\S]*))$/.exec(condition) ?? [];
  // A value with a comma or a parenthesis has to be in quotes here.
  if (!column || (/[()]/.test(value!) && !/^("[\s\S]*"|\([\s\S]*\))$/.test(value!))) {
    throw new BadFilter(condition);
  }
  return holds(row, column, filter!);
}

function answer(url: URL, init: RequestInit): Response {
  if (url.pathname.includes("/rpc/")) return Response.json([]);
  const table = url.pathname.split("/").at(-1)!;
  if (!tables[table]) throw new Error(`The corpus fake has no table ${table}.`);
  let rows = [...tables[table]];
  try {
    for (const [key, value] of url.searchParams) {
      if (["select", "order", "limit", "offset"].includes(key)) continue;
      rows = rows.filter((row) =>
        key === "or" || key === "and"
          ? matches(row, `${key}${value}`)
          : holds(row, key, value)
      );
    }
  } catch (error) {
    if (!(error instanceof BadFilter)) throw error;
    return Response.json({ code: "PGRST100", message: error.message }, { status: 400 });
  }
  const order = (url.searchParams.get("order") ?? "").split(",").filter(Boolean);
  for (const [column, direction] of order.reverse().map((o) => o.split("."))) {
    const sign = direction === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      const [x, y] = [String(a[column!]), String(b[column!])];
      return x === y ? 0 : x < y ? -sign : sign;
    });
  }
  const total = rows.length;
  const offset = Number(url.searchParams.get("offset") ?? 0);
  rows = rows.slice(offset, offset + Number(url.searchParams.get("limit") ?? 1000));
  // `.single()` asks for an object: anything but one row is a 406.
  if (new Headers(init.headers).get("accept")?.includes("pgrst.object")) {
    return rows.length === 1
      ? Response.json(rows[0])
      : Response.json({ code: "PGRST116", message: "not one row" }, { status: 406 });
  }
  const range = rows.length ? `${offset}-${offset + rows.length - 1}` : "*";
  return Response.json(rows, {
    status: 200,
    headers: { "content-range": `${range}/${total}` },
  });
}

/** The ways a read fails. A 404 is a table or function PostgREST doesn't
 *  know; a gateway can send one without a body. */
export const FAILURES: Record<string, () => Promise<Response>> = {
  "status 500": async () =>
    Response.json({ code: "57014", message: "statement timeout" }, { status: 500 }),
  "status 522": async () => new Response("origin", { status: 522 }),
  "no answer in time": async () => {
    throw new DOMException("timed out", "TimeoutError");
  },
  "status 404": async () =>
    Response.json({ code: "PGRST205", message: "schema cache" }, { status: 404 }),
  "status 404 without a body": async () => new Response("", { status: 404 }),
  "a success without a body": async () => new Response(null, { status: 204 }),
  "a success with a null": async () => Response.json(null),
  "a list that is cut off": async () => new Response('[{"id":', { status: 200 }),
};

/** The table or function each read asked. */
let reads: string[] = [];
let fail: ((read: number, name: string) => Promise<Response> | null) | null = null;

/** Counts from zero again; `failure` answers the reads it returns for, by
 *  number and by the name of the table or function. */
export function failWith(failure: typeof fail): void {
  reads = [];
  fail = failure;
}

let gitHubDown = false;

/** Until the next call, GitHub answers 502 to everything. */
export function failGitHub(down: boolean): void {
  gitHubDown = down;
}

/** Database reads since the last `failWith`. */
export const readCount = () => reads.length;

/** How often each table or function was read since then. */
export function readsByTable(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of reads) counts[table] = (counts[table] ?? 0) + 1;
  return counts;
}

/** Stands in for the global fetch. GitHub lists the rule files, and has the
 *  raw file of a provision that names one. */
export async function corpusFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const gitHub = /(^|\.)github(usercontent)?\.com$/.test(url.hostname);
  if (gitHub && gitHubDown) return new Response("down", { status: 502 });
  if (url.hostname === "api.github.com") {
    return Response.json({
      tree: tables.rulespec_files!.map((row) => ({ path: row.file_path, type: "blob" })),
    });
  }
  if (url.pathname.endsWith("/us/policies/irs/credit.yaml")) {
    return new Response(yamlOf({ zz_linked: "26 USC 38(a)" }));
  }
  if (url.hostname === "raw.githubusercontent.com") {
    return new Response("not found", { status: 404 });
  }
  const name = url.pathname.split("/").at(-1)!;
  reads.push(name);
  const failure = fail?.(reads.length - 1, name);
  return failure ?? answer(url, init);
}
