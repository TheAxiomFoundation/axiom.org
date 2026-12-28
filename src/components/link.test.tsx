import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(
  () => [] as Array<{ href: unknown; prefetch: unknown }>,
);

vi.mock("next/navigation", () => ({ usePathname: () => "/blog" }));

vi.mock("next/link", () => ({
  default: ({ children, href, prefetch, ...props }: any) => {
    seen.push({ href, prefetch });
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  },
}));

import { Footer } from "@axiom-foundation/ui";
import Link from "@/components/link";
import { NavClient } from "@/components/nav-client";

const ROOT = process.cwd();

/** Sources under `dir`, tests left out, as paths from the repo root. */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.[cm]?[jt]sx?$/.test(entry.name) &&
        !/\.test\./.test(entry.name)
        ? [relative(ROOT, join(ROOT, path))]
        : [];
    },
  );
}

beforeEach(() => {
  seen.length = 0;
});

describe("Link", () => {
  it("never preloads, whatever the caller passes", () => {
    const props = { href: "/team", prefetch: true };
    render(<Link {...props}>Team</Link>);
    expect(seen).toEqual([{ href: "/team", prefetch: false }]);
  });

  it("hands every other prop on", () => {
    render(
      <Link href="/team" className="quiet" aria-label="The team">
        Team
      </Link>,
    );
    const link = screen.getByRole("link", { name: "The team" });
    expect(link).toHaveAttribute("href", "/team");
    expect(link).toHaveClass("quiet");
    expect(link).toHaveTextContent("Team");
  });

  it("the menu preloads nothing", () => {
    render(<NavClient />);
    expect(seen.map((link) => link.href)).toEqual(
      expect.arrayContaining(["/", "/demos", "/demos?d=chatbot", "/team"]),
    );
    expect(seen.filter((link) => link.prefetch !== false)).toEqual([]);
  });

  it("the footer preloads nothing", () => {
    render(<Footer renderLink={Link} />);
    expect(seen.map((link) => link.href)).toEqual(
      expect.arrayContaining(["/demos", "/validation", "/about"]),
    );
    expect(seen.filter((link) => link.prefetch !== false)).toEqual([]);
  });

  // The layout, the menu and every list take their links from this file, so
  // a new list cannot bring the preloading back by accident.
  it("is the only source that imports next/link", () => {
    const all = [...sources("src"), ...sources("packages/ui/src")];
    expect(all).toEqual(
      expect.arrayContaining([
        "src/app/layout.tsx",
        "src/components/nav-client.tsx",
        "src/components/axiom/section/browse-view.tsx",
        "packages/ui/src/components/nav.tsx",
      ]),
    );
    expect(
      all.filter((file) =>
        /["'`]next\/link["'`]/.test(readFileSync(join(ROOT, file), "utf8")),
      ),
    ).toEqual(["src/components/link.tsx"]);
  });
});
