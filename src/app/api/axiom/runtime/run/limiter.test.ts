import { beforeEach, expect, it } from "vitest";

import { _resetRunRouteState, isRateLimited } from "./limiter";

beforeEach(_resetRunRouteState);

it("takes 40 requests a minute from one address, and none beyond them", () => {
  const limited = Array.from({ length: 41 }, () => isRateLimited("one"));
  expect(limited).toEqual([...Array(40).fill(false), true]);
  expect(isRateLimited("another")).toBe(false);
});
