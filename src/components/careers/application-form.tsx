"use client";

import { useEffect, useRef } from "react";

interface AshbyEmbed {
  settings: Record<string, unknown>;
  initialize?: () => void;
  iFrame?: () => {
    load: (settings: Record<string, unknown>) => void;
    getIframeElement: () => HTMLIFrameElement | null;
  };
}

declare global {
  interface Window {
    __Ashby?: AshbyEmbed;
  }
}

const SCRIPT_ID = "ashby-embed-script";

/**
 * Ashby's own application form, in its iframe. Answers, resumes and videos go
 * straight to Ashby and never pass through axiom.org. The embed script reads
 * `utm_source` from the page address and records it as the candidate's source.
 *
 * `autoLoad` is off, as Ashby advises for client-side routing, so this
 * component loads the form for each role it mounts for.
 */
export function ApplicationForm({
  boardUrl,
  jobId,
  title,
}: {
  boardUrl: string;
  jobId: string;
  title: string;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = container.current;
    const load = () => {
      const embed = window.__Ashby;
      if (!node?.isConnected || !embed?.initialize || !embed.iFrame) return;
      embed.initialize();
      embed.iFrame().load({ jobPostingId: jobId });
      embed
        .iFrame()
        .getIframeElement()
        ?.setAttribute("title", `Application form: ${title}`);
    };

    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (!script) {
      window.__Ashby = {
        settings: {
          ashbyBaseJobBoardUrl: boardUrl,
          displayMode: "application-form-only",
          autoLoad: false,
          autoScroll: false,
        },
      };
      script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.src = `${boardUrl}/embed?version=2`;
      script.async = true;
      document.body.appendChild(script);
    }
    // Loads at once when the script is already here, else when it arrives.
    load();
    script.addEventListener("load", load);

    // Ashby's own scrolling also fires when the form first loads, which would
    // carry people past the job description. Scroll only once they submit.
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== new URL(boardUrl).origin) return;
      if (
        event.data === "application_submitted" ||
        event.data === "application_errored"
      ) {
        node?.scrollIntoView({ block: "start" });
      }
    };
    window.addEventListener("message", onMessage);

    return () => {
      window.removeEventListener("message", onMessage);
      script.removeEventListener("load", load);
      node?.replaceChildren();
    };
  }, [boardUrl, jobId, title]);

  // Ashby's script finds its container by this id, and leaves the page address
  // alone when data-jid names the posting.
  return (
    <div
      id="ashby_embed"
      data-jid={jobId}
      ref={container}
      className="min-h-[600px] scroll-mt-28"
    />
  );
}
