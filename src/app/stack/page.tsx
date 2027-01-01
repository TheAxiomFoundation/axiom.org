import type { Metadata } from "next";
import { StackSystemPage } from "@/components/stack/stack-system-page";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Stack — Axiom Foundation",
    description:
      "The layers of the Axiom stack, from source documents to executable rules, and what each layer does.",
  }),
};

export default function StackPage() {
  return <StackSystemPage />;
}
