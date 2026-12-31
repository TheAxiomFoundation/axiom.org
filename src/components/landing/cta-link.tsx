import { ArrowRightIcon } from "@/components/icons";

/**
 * The arrow that ends a call-to-action text link. Every such link on the
 * homepage carries the `cta-link` class (globals.css) and closes with this
 * arrow, so they share one font, size, color and hover. Buttons
 * (`btn-primary`) are a different control and keep their own style.
 */
export function CtaArrow() {
  return <ArrowRightIcon className="cta-link-arrow" />;
}
