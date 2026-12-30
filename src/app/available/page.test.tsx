import { describe, expect, it, vi } from "vitest";
import AvailableRedirect from "./page";

vi.mock("next/navigation", () => ({
  permanentRedirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

describe("/available", () => {
  it("redirects to the roadmap's section on what you can use today", () => {
    expect(() => AvailableRedirect()).toThrow("redirect:/roadmap#available");
  });
});
