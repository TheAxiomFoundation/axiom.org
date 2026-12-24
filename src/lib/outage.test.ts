import { describe, expect, it } from "vitest";
import {
  acceptsHtml,
  autoRetryDelaySeconds,
  formatOutageReference,
  referenceFromErrorBody,
  retryDelaySeconds,
  statusFromMessage,
} from "./outage";

describe("formatOutageReference", () => {
  it("joins status, code, request id and digest", () => {
    expect(
      formatOutageReference({ status: 503, code: "mirror_unavailable", requestId: "req_7f3a", digest: "1234567" }),
    ).toBe("HTTP 503 · mirror_unavailable · request req_7f3a · ref 1234567");
  });

  it("is null when nothing safe is known", () => {
    expect(formatOutageReference(null)).toBeNull();
    expect(formatOutageReference({})).toBeNull();
  });

  it("drops anything that is not a plain code or id: bodies, URLs, keys, stack traces", () => {
    const leaky = formatOutageReference({
      status: 522,
      code: '{"status":"error","error":{"message":"boom"}}',
      requestId: "https://x.supabase.co/rest/v1/t?apikey=secret",
      digest: "Error: at Object.<anonymous> (/srv/app.js:1:1)",
    });
    expect(leaky).toBe("HTTP 522");
  });

  it("ignores a status that is not an HTTP status", () => {
    expect(formatOutageReference({ status: 9999 })).toBeNull();
    expect(formatOutageReference({ status: 503.5 })).toBeNull();
  });
});

describe("statusFromMessage", () => {
  it("keeps only the status of a server-side sentence", () => {
    expect(statusFromMessage("Supabase returned 522 for encodings.encoding_runs")).toBe(522);
    expect(statusFromMessage("compose request failed (500): {...}")).toBeNull();
    expect(statusFromMessage("HTTP 503")).toBe(503);
    expect(statusFromMessage("request failed with status 504")).toBe(504);
    expect(statusFromMessage("fetch failed")).toBeNull();
    expect(statusFromMessage(null)).toBeNull();
  });
});

describe("referenceFromErrorBody", () => {
  it("reads the API envelope's code and request id, never its message", () => {
    const ref = referenceFromErrorBody(
      503,
      { status: "error", error: { code: "mirror_unavailable", message: "secret detail" }, meta: { request_id: "req_1" } },
    );
    expect(ref).toEqual({ status: 503, code: "mirror_unavailable", requestId: "req_1" });
    expect(JSON.stringify(ref)).not.toContain("secret detail");
  });

  it("reads a bare code string and drops a sentence", () => {
    expect(referenceFromErrorBody(503, { error: "encoding_unavailable" }).code).toBe("encoding_unavailable");
    expect(referenceFromErrorBody(503, { error: "Navigation data is temporarily unavailable." }).code).toBeNull();
  });

  it("falls back to the x-request-id header and survives a missing body", () => {
    expect(referenceFromErrorBody(502, null, "abc-123")).toEqual({ status: 502, code: null, requestId: "abc-123" });
  });
});

describe("retry timing", () => {
  it("paces repeated presses: at once, then 2, 4, 8, 16 and at most 30 s", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelaySeconds)).toEqual([0, 2, 4, 8, 16, 30, 30]);
  });

  it("retries on its own after 15, 30, 60, 120, 240 s, then every 5 minutes", () => {
    expect([0, 1, 2, 3, 4, 5, 12].map(autoRetryDelaySeconds)).toEqual([15, 30, 60, 120, 240, 300, 300]);
  });
});

describe("acceptsHtml", () => {
  it("is true for a browser navigation and false for programs", () => {
    expect(acceptsHtml("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")).toBe(true);
    expect(acceptsHtml("application/json")).toBe(false);
    expect(acceptsHtml("*/*")).toBe(false);
    expect(acceptsHtml(null)).toBe(false);
  });
});
