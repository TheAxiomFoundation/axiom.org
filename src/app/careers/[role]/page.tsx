import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound, redirect } from "next/navigation";
import { ApplicationForm } from "@/components/careers/application-form";
import { ASHBY_BOARD_URL, getRoles, roleFacts } from "@/lib/ashby";
import { DEFAULT_SHARE_IMAGE, SITE_NAME } from "@/lib/share";

type Props = {
  params: Promise<{ role: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function findRole(param: string) {
  const roles = await getRoles();
  return {
    down: roles === null,
    role: roles?.find((r) => r.slug === param || r.id === param) ?? null,
  };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { role } = await findRole((await params).role);
  if (!role) return { title: "Careers — Axiom Foundation" };
  const description = [...roleFacts(role), "Apply at the Axiom Foundation."].join(" · ");
  return {
    title: `${role.title} — Axiom Foundation`,
    description,
    robots: role.listed ? undefined : { index: false },
    openGraph: {
      type: "website",
      url: "./",
      siteName: SITE_NAME,
      title: `${role.title} at the Axiom Foundation`,
      description,
      images: [DEFAULT_SHARE_IMAGE],
    },
  };
}

export default async function RolePage({ params, searchParams }: Props) {
  const { role: param } = await params;
  const { role, down } = await findRole(param);
  // Ashby did not answer: its own board is the best place to send people.
  if (down) redirect(ASHBY_BOARD_URL);
  if (!role) notFound();
  // Ashby's links carry the posting id; the readable address is canonical.
  // Keep utm_source, which the form records as the candidate's source.
  if (param !== role.slug) {
    const { utm_source: source } = await searchParams;
    redirect(
      `/careers/${role.slug}` +
        (typeof source === "string"
          ? `?utm_source=${encodeURIComponent(source)}`
          : "")
    );
  }

  return (
    <div className="home-deck careers-role relative z-1 pt-32 pb-24 px-8 max-sm:px-5">
      <article className="max-w-[720px] mx-auto">
        <header className="mb-12">
          <p className="m-0 mb-6 font-mono text-[0.72rem] tracking-[0.14em] uppercase">
            <Link
              href="/careers"
              className="text-[var(--color-ink-muted)] no-underline hover:text-[var(--color-accent)] transition-colors"
            >
              &larr; Careers
            </Link>
          </p>
          <h1 className="heading-page mb-6 text-balance">{role.title}</h1>
          <p className="m-0 mb-8 font-body text-[1.05rem] text-[var(--color-ink-secondary)]">
            {roleFacts(role).join(" · ")}
          </p>
          <a href="#apply" className="btn-primary">
            Apply for this role
          </a>
        </header>

        {/* Written by us in our own Ashby account: first-party content, the
            same trust model as the blog's Ghost posts. */}
        <div className="blog-prose" dangerouslySetInnerHTML={{ __html: role.html }} />

        <section
          id="apply"
          aria-labelledby="apply-heading"
          className="mt-16 pt-12 border-t border-[var(--color-rule)] scroll-mt-20"
        >
          <h2
            id="apply-heading"
            className="m-0 mb-4 font-display text-[1.5rem] font-light tracking-[0.02em] text-[var(--color-ink)]"
          >
            Apply
          </h2>
          <p className="m-0 mb-8 font-body text-[1rem] text-[var(--color-ink-secondary)] leading-relaxed">
            We take applications through Ashby, our hiring system. If the form
            doesn&apos;t load here, you can{" "}
            <a
              href={role.applyUrl}
              className="text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] underline underline-offset-[3px]"
            >
              apply on Ashby&apos;s site
            </a>
            . If you have a question about this role or our hiring process,
            email{" "}
            <a
              href="mailto:hiring@axiom.org"
              className="text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] underline underline-offset-[3px]"
            >
              hiring@axiom.org
            </a>
            .
          </p>
          <ApplicationForm
            boardUrl={ASHBY_BOARD_URL}
            jobId={role.id}
            title={role.title}
          />
        </section>
      </article>
    </div>
  );
}
