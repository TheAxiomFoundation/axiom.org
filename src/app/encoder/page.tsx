import type { Metadata } from "next";
import { EncoderSystemPage } from "@/components/encoder/encoder-system-page";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Encoder — Axiom Foundation",
    description:
      "The path from official source text to a published RuleSpec file: the checks, the review steps and the records each run leaves.",
  }),
};

export default function EncoderPage() {
  return <EncoderSystemPage />;
}
