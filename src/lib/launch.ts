/**
 * Newsletter signup — MailChimp hosted form (#38/#66). Passed into the
 * shared footer's "Get updates" link. (The pre-launch countdown banner
 * and its event-registration constants were removed for the v2 launch.)
 */
export const UPDATES_URL =
  "https://axiom-foundation.us12.list-manage.com/subscribe?u=43b8282de112809c41a3cff2c&id=fbea2dd394";

/**
 * The contact page's Google Form: the link Google's Send dialog gives,
 * https://docs.google.com/forms/d/e/<id>/viewform. With this empty the
 * contact page falls back to its form that opens the visitor's mail client,
 * and the privacy page says nothing of Google Forms.
 */
export const CONTACT_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSdJYkqh7rzwuONN8rufc_LWSPgocalDbesp0t2DFEPjwR9zWg/viewform";

/**
 * The blog's three newest headlines as axiom.org/blog listed them on
 * December 29, 2026. The homepage shows the live list; it falls back to
 * these when the blog does not answer, so the block is never empty.
 */
export const BLOG_HEADLINES_SAVED = [
  {
    slug: "receipt-verification-policy",
    title: "Verify a release without running the publisher\u2019s Python code",
    publishedAt: "2026-12-12",
  },
  {
    slug: "pbif-spring-2026-cohort",
    title:
      "The Axiom Foundation joins the Public Benefit Innovation Fund\u2019s Spring 2026 cohort",
    publishedAt: "2026-10-26",
  },
  {
    slug: "receipt",
    title: "Receipt, a verifier for the records agents produce",
    publishedAt: "2026-09-10",
  },
];

/**
 * For All, the Axiom Foundation's monthly newsletter (Nº 001 was the
 * edition of September 10, 2026). The archive is Mailchimp's public list
 * of sent editions. `editions` holds the three newest as that archive
 * lists them, newest first: update it with each send, since nothing reads
 * it from Mailchimp.
 */
export const NEWSLETTER = {
  name: "For All",
  archiveUrl:
    "https://us12.campaign-archive.com/home/?u=43b8282de112809c41a3cff2c&id=fbea2dd394",
  editions: [
    {
      number: "Nº 003",
      date: "2026-12-22",
      title: "Thank you for 2026, and what\u2019s ahead in 2027",
      url: "https://us12.campaign-archive.com/?u=43b8282de112809c41a3cff2c&id=2b29a637f0",
    },
    {
      number: "Nº 002",
      date: "2026-10-29",
      title: "Traceable, transparent rules for public benefits",
      url: "https://us12.campaign-archive.com/?u=43b8282de112809c41a3cff2c&id=19d26417ba",
    },
    {
      number: "Nº 001",
      date: "2026-09-10",
      title: "The first edition of the Axiom Foundation\u2019s newsletter",
      url: "https://us12.campaign-archive.com/?u=43b8282de112809c41a3cff2c&id=23da7149b0",
    },
  ],
} as const;
