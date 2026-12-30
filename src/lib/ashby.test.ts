import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanDescription, getRoles, roleFacts, slugify, toRole } from "./ashby";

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

  it("tells an empty board from an unreachable one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [] })));
    expect(await getRoles()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    expect(await getRoles()).toBeNull();
  });
});
