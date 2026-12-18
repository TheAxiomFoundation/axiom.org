# GitHub access from the site

Every server-side read of the GitHub API goes through `src/lib/github/`:

- `auth.ts` decides who the site is.
- `client.ts` sends the request: `githubJson` for REST, `githubGraphql` for
  GraphQL, and `githubRequestHeaders` for the call sites that fetch
  `raw.githubusercontent.com` themselves.

Do not add another `fetch` to `api.github.com` or another read of a token
variable. A test (`src/lib/github/auth.test.ts`) fails when a file other than
`auth.ts` reads `AXIOM_GITHUB_TOKEN`, `GITHUB_TOKEN` or `GH_TOKEN`.

## Who the site is

| Variables set | Mode | Authorization header |
| --- | --- | --- |
| `AXIOM_GITHUB_APP_ID` or `AXIOM_GITHUB_APP_PRIVATE_KEY` | App | An installation token of the App, minted on the server, kept in memory until 5 minutes before it expires. The token variables are not read. If the App cannot mint a token, the request has no Authorization header. |
| Neither App variable, a token variable | Token | `AXIOM_GITHUB_TOKEN`, else `GITHUB_TOKEN`, else `GH_TOKEN`. |
| None | None | No header. |

`AXIOM_GITHUB_APP_INSTALLATION_ID` is optional; without it the server asks
GitHub once for the App's installation on TheAxiomFoundation. The private key
is the PEM file GitHub gives (PKCS#1 or PKCS#8); a single-line value with
literal `\n` also works.

The installation token asks for these permissions only: Actions read,
Contents read, Metadata read, Pull requests read. The App must have them.

A token mint logs `[github-auth] minted an App installation token, expires
<time>`. A failed mint logs `[github-auth] App token mint failed: ...` and
retries after one minute.

## Why the client caches

The REST budget is 5,000 calls an hour per user, summed over all of that
user's tokens. A personal token on the site shares its budget with every
other tool of that person, for example hosted signing. The client:

- serves an answer from memory inside the caller's freshness window (git
  trees: 30 minutes);
- revalidates with `If-None-Match`; GitHub's 304 does not count against the
  budget;
- shares one request among concurrent reads of the same URL;
- allows at most 4 GitHub requests in flight per server instance;
- on a 403 or 429 stops all REST calls until GitHub's reset time (else one
  minute) and serves the last good answer meanwhile, logging
  `[github] 403 from GitHub; REST calls stop until <time>`.

The fetches use `cache: "no-store"`: inside `unstable_cache`, which the
corpus pages and `/ops` use, Next turns the fetch cache off anyway.

The law pages do not read GitHub when the encodings mirror
(`encodings.rulespec_files`) answers. They list GitHub only when the mirror
query fails.
