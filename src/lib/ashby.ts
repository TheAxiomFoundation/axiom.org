/**
 * Ashby job postings for /careers (server-side only).
 *
 * Ashby is the system of record: publishing, editing or closing a job there
 * changes /careers within REVALIDATE_SECONDS, with no deploy. The public
 * postings API needs no key. https://developers.ashbyhq.com/docs/public-job-posting-api
 */

import { SITE_NAME } from "@/lib/share";
import { SITE_URL } from "@/lib/urls";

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
  /** Ashby's own code for the employment type, e.g. "FullTime". */
  employmentTypeCode: string | null;
  /** When Ashby published the posting (ISO 8601). */
  publishedAt: string | null;
  remote: boolean;
  address: {
    locality: string | null;
    region: string | null;
    country: string | null;
  } | null;
  /** The posted salary range, when Ashby is set to display pay. */
  pay: { currency: string; min: number; max: number; unit: string } | null;
}

interface AshbyPayComponent {
  compensationType?: string;
  interval?: string;
  currencyCode?: string | null;
  minValue?: number | null;
  maxValue?: number | null;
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
  publishedAt?: string;
  isRemote?: boolean;
  address?: {
    postalAddress?: {
      addressLocality?: string;
      addressRegion?: string;
      addressCountry?: string;
    };
  };
  shouldDisplayCompensationOnJobPostings?: boolean;
  compensation?: {
    compensationTierSummary?: string | null;
    summaryComponents?: AshbyPayComponent[];
  };
}

const EMPLOYMENT_TYPES: Record<string, string> = {
  FullTime: "Full time",
  PartTime: "Part time",
  Intern: "Internship",
  Contract: "Contract",
  Temporary: "Temporary",
};

/** Ashby's pay intervals, as schema.org's unitText. */
const PAY_UNITS: Record<string, string> = {
  "1 HOUR": "HOUR",
  "1 DAY": "DAY",
  "1 WEEK": "WEEK",
  "1 MONTH": "MONTH",
  "1 YEAR": "YEAR",
};

/** The salary range Ashby displays, or null when it gives no usable one. */
function payRange(job: AshbyJob): Role["pay"] {
  if (!job.shouldDisplayCompensationOnJobPostings) return null;
  const salary = job.compensation?.summaryComponents?.find(
    (part) => part.compensationType === "Salary"
  );
  const unit = PAY_UNITS[salary?.interval ?? ""];
  if (!salary?.currencyCode || !unit) return null;
  const { minValue: min, maxValue: max } = salary;
  if (typeof min !== "number" || typeof max !== "number") return null;
  return { currency: salary.currencyCode, min, max, unit };
}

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
  const postal = job.address?.postalAddress;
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
    employmentTypeCode: job.employmentType ?? null,
    publishedAt: job.publishedAt ?? null,
    remote: job.isRemote === true,
    address: postal
      ? {
          locality: postal.addressLocality ?? null,
          region: postal.addressRegion ?? null,
          country: postal.addressCountry ?? null,
        }
      : null,
    pay: payRange(job),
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

/** Ashby's employment types, as the values Google's job search reads. */
const SCHEMA_EMPLOYMENT_TYPES: Record<string, string> = {
  FullTime: "FULL_TIME",
  PartTime: "PART_TIME",
  Intern: "INTERN",
  Contract: "CONTRACTOR",
  Temporary: "TEMPORARY",
};

/** Google asks for a two-letter country code and also takes a name. */
const COUNTRY_CODES: Record<string, string> = { "United States": "US" };

/**
 * A role as a schema.org JobPosting, the structured data Google's job
 * search reads from a role page. Ashby's hosted board used to carry it;
 * that board is switched off, so the role page is the only place it lives.
 * https://developers.google.com/search/docs/appearance/structured-data/job-posting
 *
 * Null for a role Google's guidelines would reject or that should stay out
 * of search: one shared by direct link only, one with no posting date, and
 * one that names no place while not being remote.
 */
export function jobPostingJsonLd(role: Role): Record<string, unknown> | null {
  if (!role.listed || !role.publishedAt) return null;
  const place = role.address ?? {
    locality: role.location,
    region: null,
    country: null,
  };
  if (!role.remote && !place.locality) return null;
  const country = place.country
    ? (COUNTRY_CODES[place.country] ?? place.country)
    : null;
  const employmentType =
    SCHEMA_EMPLOYMENT_TYPES[role.employmentTypeCode ?? ""];

  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: role.title,
    description: role.html,
    datePosted: role.publishedAt,
    url: `${SITE_URL}/careers/${role.slug}`,
    // The application form is on the role page itself.
    directApply: true,
    identifier: {
      "@type": "PropertyValue",
      name: SITE_NAME,
      value: role.id,
    },
    hiringOrganization: {
      "@type": "Organization",
      name: SITE_NAME,
      sameAs: SITE_URL,
      logo: `${SITE_URL}/axiom-icon-512.png`,
    },
    ...(employmentType ? { employmentType } : {}),
    ...(place.locality
      ? {
          jobLocation: {
            "@type": "Place",
            address: {
              "@type": "PostalAddress",
              addressLocality: place.locality,
              ...(place.region ? { addressRegion: place.region } : {}),
              ...(country ? { addressCountry: country } : {}),
            },
          },
        }
      : {}),
    ...(role.remote
      ? {
          jobLocationType: "TELECOMMUTE",
          ...(country
            ? {
                applicantLocationRequirements: {
                  "@type": "Country",
                  name: country,
                },
              }
            : {}),
        }
      : {}),
    ...(role.pay
      ? {
          baseSalary: {
            "@type": "MonetaryAmount",
            currency: role.pay.currency,
            value: {
              "@type": "QuantitativeValue",
              minValue: role.pay.min,
              maxValue: role.pay.max,
              unitText: role.pay.unit,
            },
          },
        }
      : {}),
  };
}
