/**
 * Copy for /work-with-us.
 *
 * The headline and the opening lines of the
 * government, builder, AI developer and research sections come from the
 * retired overview page's "What we enable", which the overview PDF still
 * carries (pdf/overview/axiom-overview.html).
 * The government stages come from our recent decks.
 *
 * This page states no prices, and names only the funder the blog has
 * already announced.
 */

export const CONTACT_EMAIL = "hello@axiom.org";

/**
 * Where every "get in touch" button goes: the contact page's form. A link
 * whose text is the email address itself still opens an email.
 */
export const CONTACT_PATH = "/contact";

export const LEDE =
  "Encoding the law once, in the open, means no one has to re-implement it privately. The Axiom Foundation works with the people who put the rules to work.";

export const GOVERNMENT = {
  id: "governments",
  kicker: "For governments",
  title: "Stop paying to re\u2011implement the same rules",
  intro:
    "Every level of government rebuilds the same rules separately. States re-implement SNAP, Medicaid, and TANF inside vendor systems, and oversight reads prose while the operative logic sits in code nobody in government can open. The Axiom Foundation publishes the rules once, cited and dated, so delivery systems, vendors, auditors, and the people who write the laws all work from the same open source of truth.",
  stagesLabel: "Start small, and expand as the evidence builds",
  stages: [
    {
      n: "1",
      title: "Scope or prototype",
      body: "A scoping study or a short sprint shows what the open rules can do for one program in your state.",
    },
    {
      n: "2",
      title: "Validate your current rules",
      body: "Your team and ours check the encoded rules against your policy documents and your existing system.",
    },
    {
      n: "3",
      title: "Run in production",
      body: "Your own system runs on the rules you validated. We support the integration and the operations.",
    },
  ],
  also: "We also work with the systems integrators and vendors that build and run state eligibility systems.",
  status:
    "Our first pilot with a state agency tests open encodings of SNAP eligibility rules, with support from the Public Benefit Innovation Fund, a program of Renaissance Philanthropy.",
  statusHref: "/blog/pbif-spring-2026-cohort",
  statusLink: "Read about the pilot",
  cta: "Talk to us about your program",
};

export const BUILDERS = {
  id: "builders",
  kicker: "For builders",
  title: "Ground truth for the rules your product touches",
  intro:
    "If your product touches taxes, benefits, or eligibility, someone on your team re-implemented law from prose and hoped. That rules layer is the hardest and least differentiated part of the stack. The Axiom Foundation offers it as shared infrastructure, so you build only what only you can build.",
  optionsLabel: "Three ways to build on the rules",
  /** `surface` is the id of the row in /verify's list that gives the status. */
  options: [
    {
      surface: "api",
      title: "Call the hosted API",
      body: "The API takes a household\u2019s facts and returns the result of a program\u2019s rules.",
      link: "Read the API reference",
      href: "https://api.axiom.org/docs",
    },
    {
      surface: "mcp",
      title: "Connect the MCP server",
      body: "The server gives an AI agent tools to search the rules, read them and run them.",
      link: "Read the documentation",
      href: "https://api.axiom.org/docs/mcp",
    },
    {
      surface: "engine",
      title: "Run the rules engine locally",
      body: "The engine runs the published rules on your own machine.",
      link: "Get the engine on GitHub",
      href: "https://github.com/TheAxiomFoundation/axiom-rules-engine",
    },
  ],
  cta: "Tell us what you are building",
};

export const AI_DEVELOPERS = {
  id: "ai-developers",
  kicker: "For AI developers",
  title: "Make AI truthful about the law",
  intro:
    "Models answer eligibility and tax questions at enormous volume, fluently and confidently, with no way for anyone to know whether the answer is right. The Axiom Foundation publishes the law as executable, cited code that a model can call instead of guess and cite instead of paraphrase.",
  goal: "One of our goals is to be a source of truth for AI models. Get in touch if you build them.",
  cta: "Start a conversation",
};

export const RESEARCH = {
  id: "research",
  kicker: "For researchers",
  title: "A citable, executable corpus of law",
  intro:
    "Policy research re-implements the tax-and-transfer system one paper at a time, which makes results hard to compare and harder to reproduce. The Axiom Foundation publishes the rules as effective-dated, executable encodings, and the computation graph becomes analyzable data in its own right.",
  demo: {
    title: "Explore benefits cliffs",
    href: "/demos?d=snap",
    poster: "/demo-posters/snap.png",
  },
  cta: "Tell us about your research",
};

export const SUPPORT = {
  id: "support",
  kicker: "For funders",
  title: "Join us in building Axiom",
  lead: "By supporting the encoding, philanthropy keeps the rules open and free to use.",
  body: "If you care about economic security, public interest technology or trustworthy AI, there is a place for you in this work. We are seeking funding and in\u2011kind support.",
  cta: "Join us",
};
