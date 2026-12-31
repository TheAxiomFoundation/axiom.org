import type { Metadata } from "next";
import { VerifyPage } from "@/components/verify/verify-page";
import { pageMetadata } from "@/lib/share";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Verify — Axiom Foundation",
    description:
      "US launch verification evidence, reproducible checks, repository closure, and open issues.",
  }),
};

export default function Page() {
  return <VerifyPage />;
}
