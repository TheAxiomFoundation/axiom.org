import { outageHtmlResponse } from "@/lib/outage-html";
import { acceptsHtml, referenceFromErrorBody } from "@/lib/outage";

const HEADLINE = "This data can’t load right now";
const MESSAGE =
  "The rules service behind this address is not answering. The problem is on our side, not with your connection.";

/**
 * Wraps an API route's GET so a person who opens the address in a browser
 * sees the unavailable screen instead of a JSON error. Only a failure
 * (5xx) to a request whose Accept names text/html changes: a program that
 * asks for JSON (or sends no text/html) gets the response exactly as
 * before, and every success response is returned untouched. The screen
 * keeps the status (503 stays 503, with Retry-After) and shows only the
 * status, error code and request id from the body, never its message.
 */
export function withBrowserOutagePage<R extends Request, A extends unknown[]>(
  handler: (request: R, ...args: A) => Response | Promise<Response>,
): (request: R, ...args: A) => Promise<Response> {
  return async (request: R, ...args: A) => {
    const wantsPage = acceptsHtml(request.headers.get("accept"));
    let response: Response;
    try {
      response = await handler(request, ...args);
    } catch (error) {
      if (!wantsPage) throw error;
      console.error("API route failed:", error);
      return outageHtmlResponse({ status: 500, headline: HEADLINE, message: MESSAGE });
    }
    if (!wantsPage || response.status < 500) return response;
    let body: unknown = null;
    try {
      body = await response.clone().json();
    } catch {
      body = null;
    }
    const retryAfter = response.headers.get("retry-after");
    return outageHtmlResponse(
      {
        status: response.status,
        headline: HEADLINE,
        message: MESSAGE,
        reference: referenceFromErrorBody(response.status, body, response.headers.get("x-request-id")),
      },
      retryAfter && /^\d{1,5}$/.test(retryAfter) ? { "retry-after": retryAfter } : undefined,
    );
  };
}
