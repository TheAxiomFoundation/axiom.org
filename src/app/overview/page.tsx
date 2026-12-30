import { permanentRedirect } from "next/navigation";

/**
 * The one-page overview is retired. Its "What we enable" text now opens the
 * audience sections of /work-with-us, so old links land there. The PDF stays
 * at /Axiom-Foundation-Overview.pdf (print source in pdf/overview).
 */
export default function OverviewRedirect() {
  permanentRedirect("/work-with-us");
}
