/**
 * The contact page's Google Form, in Google's own frame. What a visitor
 * enters goes straight to Google and never passes through axiom.org.
 */

/**
 * The address a Google Form embeds at, from the link Google's Send dialog
 * gives (docs.google.com/forms/d/e/<id>/viewform). Null for anything else,
 * a forms.gle short link included: the page then keeps its email form.
 */
export function googleFormEmbedSrc(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "docs.google.com") return null;
  if (!/^\/forms\/d\/e\/[\w-]+\/viewform$/.test(parsed.pathname)) return null;
  return `${parsed.origin}${parsed.pathname}?embedded=true`;
}

export function ContactFormEmbed({ src, formUrl }: { src: string; formUrl: string }) {
  return (
    <div className="contact-embed">
      <iframe
        src={src}
        title="Contact form"
        loading="lazy"
        className="contact-embed-frame"
      />
      <p className="contact-embed-note">
        If the form doesn&apos;t load, you can{" "}
        <a href={formUrl} target="_blank" rel="noopener noreferrer">
          open it in a new tab
        </a>{" "}
        or email <a href="mailto:hello@axiom.org">hello@axiom.org</a>.
      </p>
    </div>
  );
}
