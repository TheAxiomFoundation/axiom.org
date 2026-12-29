"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";

/**
 * Next's Link, without preloading. In production Next's own default fetches
 * the page behind every link in or near the viewport, so opening one page
 * also asked for every page in the menu and every row of a list. This one
 * asks for a page when the reader opens it.
 *
 * Every link in src/ uses it: link.test.tsx fails on an import of next/link
 * anywhere else.
 */
export default function Link(
  props: Omit<ComponentProps<typeof NextLink>, "prefetch">,
) {
  return <NextLink {...props} prefetch={false} />;
}
