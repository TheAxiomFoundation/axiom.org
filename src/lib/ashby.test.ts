import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanDescription,
  closingTime,
  getRoles,
  jobPostingJsonLd,
  roleFacts,
  slugify,
  toRole,
} from "./ashby";

const job = {
  id: "eae5807f-8e53-45ca-a7af-2cbecab0569c",
  title: "Forward Deployed Engineer, Government",
  location: "New York City",
  employmentType: "FullTime",
  applyUrl: "https://jobs.ashbyhq.com/x/1/application",
  shouldDisplayCompensationOnJobPostings: true,
  compensation: { compensationTierSummary: "$1K – $2K" },
};

afterEach(() => vi.unstubAllGlobals());

describe("ashby", () => {
  it("makes a readable slug from the title", () => {
    expect(slugify(job.title)).toBe("forward-deployed-engineer-government");
  });

  it("strips inline styles and keeps one h1 on the page", () => {
    expect(
      cleanDescription('<h1 style="a">A</h1><h2>B</h2><p style="min-height:1.5em">C</p>')
    ).toBe("<h2>A</h2><h3>B</h3><p>C</p>");
    expect(cleanDescription("<h2>B</h2>")).toBe("<h2>B</h2>");
  });

  it("shows pay only when Ashby is set to display it", () => {
    expect(roleFacts(toRole(job))).toEqual(["New York City", "Full time", "$1K – $2K"]);
    expect(
      toRole({ ...job, shouldDisplayCompensationOnJobPostings: false }).salary
    ).toBeNull();
  });

  describe("job-listing data", () => {
    const posted = {
      ...job,
      publishedAt: "2026-12-30T02:35:55.660+00:00",
      descriptionHtml: "<h2>The role</h2><p>Work with agencies.</p>",
      descriptionPlain:
        "The role\n\nWork with agencies.\n\nTo apply: applications close Thursday, January 14, 2027, at 11:59 p.m. ET, and include a video.",
      address: {
        postalAddress: {
          addressLocality: "New York City",
          addressRegion: "New York",
          addressCountry: "United States",
        },
      },
      compensation: {
        compensationTierSummary: "$1K – $2K",
        summaryComponents: [
          {
            compensationType: "Salary",
            interval: "1 YEAR",
            currencyCode: "USD",
            minValue: 1000,
            maxValue: 2000,
          },
        ],
      },
    };

    it("describes a role the way Google's job search reads it", () => {
      expect(jobPostingJsonLd(toRole(posted))).toEqual({
        "@context": "https://schema.org",
        "@type": "JobPosting",
        title: "Forward Deployed Engineer, Government",
        description: "<h2>The role</h2><p>Work with agencies.</p>",
        datePosted: "2026-12-30T02:35:55.660+00:00",
        validThrough: "2027-01-14T23:59:00-05:00",
        url: "https://axiom.org/careers/forward-deployed-engineer-government",
        directApply: true,
        identifier: {
          "@type": "PropertyValue",
          name: "Axiom Foundation",
          value: "eae5807f-8e53-45ca-a7af-2cbecab0569c",
        },
        hiringOrganization: {
          "@type": "Organization",
          name: "Axiom Foundation",
          sameAs: "https://axiom.org",
          logo: "https://axiom.org/axiom-icon-512.png",
        },
        employmentType: "FULL_TIME",
        jobLocation: {
          "@type": "Place",
          address: {
            "@type": "PostalAddress",
            addressLocality: "New York City",
            addressRegion: "New York",
            addressCountry: "US",
          },
        },
        baseSalary: {
          "@type": "MonetaryAmount",
          currency: "USD",
          value: {
            "@type": "QuantitativeValue",
            minValue: 1000,
            maxValue: 2000,
            unitText: "YEAR",
          },
        },
      });
    });

    it("reads the closing time from the posting's own sentence, in Eastern time", () => {
      expect(
        closingTime("applications close Thursday, January 14, 2027, at 11:59 p.m. ET"),
      ).toBe("2027-01-14T23:59:00-05:00");
      // Summer: Eastern time is four hours behind UTC.
      expect(closingTime("Applications close July 9, 2027, at 5 pm ET")).toBe(
        "2027-07-09T17:00:00-04:00",
      );
      // A date alone closes at the end of that day.
      expect(closingTime("Applications close on March 1, 2027.")).toBe(
        "2027-03-01T23:59:00-05:00",
      );
      expect(closingTime("We review applications as they come in.")).toBeNull();
      expect(closingTime("Applications close February 31, 2027.")).toBeNull();
    });

    it("gives no closing time to a posting that states none", () => {
      const { descriptionPlain: _plain, ...open } = posted;
      expect(jobPostingJsonLd(toRole(open))).not.toHaveProperty("validThrough");
    });

    it("writes none for the general-interest posting", () => {
      expect(jobPostingJsonLd(toRole({ ...posted, department: "General" }))).toBeNull();
    });

    it("leaves pay out when Ashby is set to hide it", () => {
      const hidden = { ...posted, shouldDisplayCompensationOnJobPostings: false };
      expect(jobPostingJsonLd(toRole(hidden))).not.toHaveProperty("baseSalary");
    });

    it("falls back to the posting's location line when Ashby gives no address", () => {
      const { address: _address, ...plain } = posted;
      expect(jobPostingJsonLd(toRole(plain))).toMatchObject({
        jobLocation: { address: { addressLocality: "New York City" } },
      });
    });

    it("marks a remote role as one", () => {
      expect(jobPostingJsonLd(toRole({ ...posted, isRemote: true }))).toMatchObject({
        jobLocationType: "TELECOMMUTE",
        applicantLocationRequirements: { "@type": "Country", name: "US" },
      });
    });

    it("writes none for a role shared by direct link only, or with no posting date", () => {
      expect(jobPostingJsonLd(toRole({ ...posted, isListed: false }))).toBeNull();
      expect(jobPostingJsonLd(toRole(job))).toBeNull();
    });
  });

  it("tells an empty board from an unreachable one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    expect(await getRoles()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    expect(await getRoles()).toBeNull();
  });
});
