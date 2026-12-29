import { Hero } from "@/components/landing/hero";
import { EncodingMarquee } from "@/components/landing/encoding-marquee";
import { TheGapSection } from "@/components/landing/the-gap-section";
import { EncoderSection } from "@/components/landing/encoder-section";
import { RuleSpecSection } from "@/components/landing/rulespec-section";
import { GraphSection } from "@/components/landing/graph-section";
import { FoundationSection } from "@/components/landing/foundation-section";
import { CitationNetwork3D } from "@/components/landing/citation-network-3d";
import {
  EncodingFilesFigure,
  JourneyCountsNote,
  ProvisionsFigure,
} from "@/components/landing/stack-counts";
import { LatestPosts } from "@/components/landing/latest-posts";
import { NewsSection } from "@/components/landing/news-section";

// The corpus figures and the blog list read live sources; the rest of the
// page is static. Same window as /coverage.
export const revalidate = 600;

export default function Home() {
  return (
    // .home-deck scopes the homepage's look (globals.css): serif headings,
    // accent labels, rounded cards, and opaque sections below the hero.
    <div className="home-deck">
      <CitationNetwork3D />
      {/* First screen: exactly one viewport — hero filling the middle,
          the encoding marquee as the bottom edge. */}
      <div className="relative z-1 flex min-h-svh flex-col">
        <Hero />
        <EncodingMarquee />
      </div>
      <TheGapSection />
      <EncoderSection
        counts={{
          provisions: <ProvisionsFigure />,
          encodings: <EncodingFilesFigure />,
          note: <JourneyCountsNote />,
        }}
      />
      <RuleSpecSection />
      <GraphSection />
      <NewsSection posts={<LatestPosts />} />
      <FoundationSection />
    </div>
  );
}
