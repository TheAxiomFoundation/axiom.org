"use client";

import { useEffect, useState } from "react";
import { ArrowRightIcon } from "@/components/icons";
import { trackAxiomEvent } from "@/lib/analytics";

export function Hero() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Shares the first viewport with the encoding marquee below:
  // flex-1 fills whatever height remains so the marquee lands on
  // the viewport's bottom edge.
  return (
    <section className="relative z-1 flex flex-1 flex-col justify-center py-10 px-8">
      <div
        className={`w-full max-w-[1280px] mx-auto transition-all duration-800 ${
          mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-10"
        }`}
        style={{ transitionTimingFunction: "var(--ease-out)" }}
      >
        {/* Copy anchored left; right half is intentionally empty so
            the 3D graph in the background (projected right-of-centre)
            reads as the hero's visual counterpart. */}
        <div className="max-w-[560px]">
          {/* Hiring, said once at the top: a notice over the headline. */}
          <a
            href="/careers"
            onClick={() => trackAxiomEvent("hero_cta_clicked", { cta: "careers" })}
            className="hero-hiring"
          >
            <span className="hero-hiring-name">We&apos;re hiring</span>
            <span className="hero-hiring-go">
              See the open roles
              <ArrowRightIcon className="hero-hiring-arrow" />
            </span>
          </a>
          <h1 className="text-balance font-display text-[clamp(2.1rem,4.2vw,3.3rem)] font-light leading-[1.02] tracking-[-0.02em] text-[var(--color-ink)]">
            Computable law{" "}
            <span className="text-gradient">for all.</span>
          </h1>

          <p className="mt-4 text-pretty font-body text-[1.125rem] leading-relaxed text-[var(--color-ink-secondary)]">
            Open, machine-readable encodings of the world&apos;s rules &mdash;
            starting with tax and benefit policy.{" "}
            <span className="serif-italic text-[var(--color-ink)]">
              Cited, time-aware, and executable
            </span>
            , so anyone can run, audit, or reform them.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-4">
            {/* /app is the app's public address on every host. /axiom is
                its internal mount, which axiom.org redirects to /app. */}
            <a
              href="/app"
              onClick={() => trackAxiomEvent("hero_cta_clicked", { cta: "explore_the_law" })}
              className="btn-primary"
            >
              Explore the law
              <ArrowRightIcon className="w-5 h-5" />
            </a>
            <a
              href="#encoder"
              onClick={() => trackAxiomEvent("hero_cta_clicked", { cta: "see_encoder_run" })}
              className="btn-outline"
            >
              See the encoder run
            </a>
          </div>
        </div>
      </div>

    </section>
  );
}
