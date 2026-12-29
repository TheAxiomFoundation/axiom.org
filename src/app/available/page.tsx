import { permanentRedirect } from "next/navigation";

/**
 * "What's available" is now a section of the roadmap, so old links land on
 * that section.
 */
export default function AvailableRedirect() {
  permanentRedirect("/roadmap#available");
}
