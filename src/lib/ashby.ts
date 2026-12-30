/**
 * Ashby job postings for /careers (server-side only).
 *
 * Ashby is the system of record: publishing, editing or closing a job there
 * changes /careers within REVALIDATE_SECONDS, with no deploy. The public
 * postings API needs no key. https://developers.ashbyhq.com/docs/public-job-posting-api
 */

const REQUEST_TIMEOUT_MS = 6000;
const REVALIDATE_SECONDS = 300;

/** The board's name in jobs.ashbyhq.com/<name>. Dev can point at another. */
const BOARD = process.env.ASHBY_JOB_BOARD ?? "axiomfoundation";
const API_BASE =
  process.env.ASHBY_API_BASE ?? "https://api.ashbyhq.com/posting-api/job-board";

/** Where Ashby's form script and frame load from. The hosted board at this
 * address is switched off, so never link people to it or to a page under it. */
export const ASHBY_BOARD_URL = `https://jobs.ashbyhq.com/${BOARD}`;

export interface Role {
  id: string;
  slug: string;
  title: string;
  team: string | null;
  location: string | null;
  employmentType: string | null;
  salary: string | null;
  /** False for a posting Ashby shares by direct link only. */
  listed: boolean;
  html: string;
  applyUrl: string;
}

export interface AshbyJob {
  id: string;
  title: string;
  team?: string;
  department?: string;
  location?: string;
  employmentType?: string;
  isListed?: boolean;
  descriptionHtml?: string;
  applyUrl: string;
  shouldDisplayCompensationOnJobPostings?: boolean;
  compensation?: { compensationTierSummary?: string | null };
}

const EMPLOYMENT_TYPES: Record<string, string> = {
  FullTime: "Full time",
  PartTime: "Part time",
  Intern: "Internship",
  Contract: "Contract",
  Temporary: "Temporary",
};

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Drop the editor's inline styles so the site's type applies, and move
 *  headings down a level when the posting uses h1, which the page title holds. */
export function cleanDescription(html: string): string {
  const unstyled = html.replace(/(<[^>]*?)\sstyle="[^"]*"/g, "$1");
  if (!/<h1[\s>]/i.test(unstyled)) return unstyled;
  return unstyled.replace(
    /<(\/?)h([1-5])(?=[\s>])/gi,
    (_, close: string, level: string) => `<${close}h${Number(level) + 1}`
  );
}

export function toRole(job: AshbyJob): Role {
  const pay = job.compensation?.compensationTierSummary;
  return {
    id: job.id,
    slug: slugify(job.title),
    title: job.title.trim(),
    team: job.team ?? job.department ?? null,
    location: job.location ?? null,
    employmentType: job.employmentType
      ? (EMPLOYMENT_TYPES[job.employmentType] ?? job.employmentType)
      : null,
    salary: job.shouldDisplayCompensationOnJobPostings && pay ? pay : null,
    listed: job.isListed !== false,
    html: cleanDescription(job.descriptionHtml ?? ""),
    applyUrl: job.applyUrl,
  };
}

/** Every published role, unlisted ones included. Null when Ashby did not
 *  answer, which the pages keep apart from "no open roles". */
export async function getRoles(): Promise<Role[] | null> {
  try {
    const response = await fetch(
      `${API_BASE}/${encodeURIComponent(BOARD)}?includeCompensation=true`,
      {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        next: { revalidate: REVALIDATE_SECONDS },
      }
    );
    if (!response.ok) return null;
    const data = (await response.json()) as { jobs?: AshbyJob[] };
    return (data.jobs ?? []).map(toRole);
  } catch {
    return null;
  }
}

/** Location, type and pay on one line, leaving out what Ashby lacks. */
export function roleFacts(role: Role): string[] {
  return [role.location, role.employmentType, role.salary].filter(
    (fact): fact is string => Boolean(fact)
  );
}
