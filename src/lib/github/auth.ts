/**
 * Who the site is when it calls GitHub.
 *
 * Two modes, chosen by environment variables:
 *
 * - **App mode** — `AXIOM_GITHUB_APP_ID` or `AXIOM_GITHUB_APP_PRIVATE_KEY`
 *   is set. The server signs a short JWT with the App's private key,
 *   trades it for an installation access token (one hour), and keeps that
 *   token in memory until five minutes before it expires. The token has
 *   only the read permissions requested below. In App mode the personal
 *   token variables are never read: when the App cannot mint a token the
 *   request goes out with no Authorization header at all.
 * - **Token mode** — no App variable is set. Behaviour is the same as
 *   before this module: `AXIOM_GITHUB_TOKEN ?? GITHUB_TOKEN ?? GH_TOKEN`.
 *
 * Optional: `AXIOM_GITHUB_APP_INSTALLATION_ID` skips the one lookup of the
 * App's installation on the TheAxiomFoundation organization.
 *
 * Signing uses Web Crypto, so this module has no Node-only import and is
 * safe in a bundle that also reaches the browser (where no variable is
 * set and the mode is always "none").
 */

const ORG = "TheAxiomFoundation";
const API = "https://api.github.com";
/** Mint a new token this long before the current one expires. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** After a failed mint, wait this long before the next try. */
const MINT_RETRY_MS = 60 * 1000;
const MINT_TIMEOUT_MS = 8_000;

/** The read-only permissions the installation token asks for. */
export const APP_TOKEN_PERMISSIONS: Readonly<Record<string, "read">> = Object.freeze({
  actions: "read",
  contents: "read",
  metadata: "read",
  pull_requests: "read",
});

export type GitHubAuthMode = "app" | "token" | "none";

/**
 * Vercel-managed secrets sometimes carry a trailing newline (stored
 * verbatim, escaped to a literal `\n` by `vercel env pull`). Either form
 * corrupts the Authorization header into a guaranteed 401, so strip both.
 */
function clean(value: string | undefined): string | undefined {
  const cleaned = value?.replaceAll("\\n", "").trim();
  return cleaned || undefined;
}

function appId(): string | undefined {
  return clean(process.env.AXIOM_GITHUB_APP_ID);
}

function appPrivateKey(): string | undefined {
  // A PEM keeps its line breaks: only a literal "\n" becomes a newline.
  const raw = process.env.AXIOM_GITHUB_APP_PRIVATE_KEY?.replaceAll("\\n", "\n").trim();
  return raw || undefined;
}

function appInstallationId(): string | undefined {
  return clean(process.env.AXIOM_GITHUB_APP_INSTALLATION_ID);
}

/** The App switch: on as soon as either App variable is set. */
export function isAppModeConfigured(): boolean {
  return appId() !== undefined || appPrivateKey() !== undefined;
}

/** The personal token, read only in token mode. */
function legacyToken(): string | undefined {
  if (isAppModeConfigured()) return undefined;
  return (
    clean(process.env.AXIOM_GITHUB_TOKEN) ??
    clean(process.env.GITHUB_TOKEN) ??
    clean(process.env.GH_TOKEN)
  );
}

export function githubAuthMode(): GitHubAuthMode {
  if (isAppModeConfigured()) return "app";
  return legacyToken() ? "token" : "none";
}

// ---------------------------------------------------------------------------
// App token

interface InstallationToken {
  token: string;
  expiresAt: number;
}

let installationToken: InstallationToken | null = null;
let mintInFlight: Promise<InstallationToken | null> | null = null;
let mintBlockedUntil = 0;
let cachedInstallationId: string | null = null;
let mintCount = 0;
let lastMintAt = 0;
/** A 401 this soon after a mint does not drop the token. */
const INVALIDATE_GAP_MS = 10 * 1000;

/** Clears the in-memory App token (tests). */
export function resetGitHubAuth(): void {
  installationToken = null;
  mintInFlight = null;
  mintBlockedUntil = 0;
  cachedInstallationId = null;
  mintCount = 0;
  lastMintAt = 0;
}

/**
 * Drops the App token after GitHub refused it (401: revoked, App
 * reinstalled), so the next request mints a new one. `sentToken` is the
 * token the refused request carried: a late 401 for an older token does
 * not drop a newer one. A 401 within INVALIDATE_GAP_MS of the last mint is
 * ignored (a just-issued token can briefly read as unknown), so a token
 * GitHub keeps refusing is re-minted at most that often. No-op in token mode.
 */
export function invalidateAppToken(sentToken?: string): void {
  if (!installationToken) return;
  if (sentToken !== undefined && sentToken !== installationToken.token) return;
  if (Date.now() < lastMintAt + INVALIDATE_GAP_MS) return;
  installationToken = null;
  mintBlockedUntil = 0;
  if (!appInstallationId()) cachedInstallationId = null;
}

/** How many installation tokens this process has minted (tests, logs). */
export function appTokenMintCount(): number {
  return mintCount;
}

function base64url(bytes: Uint8Array | string): string {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemBody(pem: string): Uint8Array {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest & 0xff);
    rest >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}

function der(tag: number, content: Uint8Array): Uint8Array {
  const head = [tag, ...derLength(content.length)];
  const out = new Uint8Array(head.length + content.length);
  out.set(head, 0);
  out.set(content, head.length);
  return out;
}

/**
 * GitHub hands out App keys as PKCS#1 ("BEGIN RSA PRIVATE KEY"); Web
 * Crypto imports only PKCS#8. Wrap the PKCS#1 key in the PKCS#8 envelope:
 * SEQUENCE { INTEGER 0, SEQUENCE { rsaEncryption OID, NULL }, OCTET STRING key }.
 * Exported for tests.
 */
export function pkcs8FromPem(pem: string): Uint8Array {
  const body = pemBody(pem);
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) return body;
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const algorithm = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ]);
  const key = der(0x04, body);
  const inner = new Uint8Array(version.length + algorithm.length + key.length);
  inner.set(version, 0);
  inner.set(algorithm, version.length);
  inner.set(key, version.length + algorithm.length);
  return der(0x30, inner);
}

/** The App JWT: RS256, issued a minute in the past, valid nine minutes. Exported for tests. */
export async function appJwt(id: string, pem: string, nowMs = Date.now()): Promise<string> {
  const now = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: id }));
  const keyBytes = pkcs8FromPem(pem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes as unknown as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${payload}`)
  );
  return `${header}.${payload}.${base64url(new Uint8Array(signature))}`;
}

async function appRequest<T>(path: string, jwt: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${jwt}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
  } as RequestInit);
  if (!response.ok) throw new Error(`GitHub App ${path.split("/")[1]} returned ${response.status}`);
  return (await response.json()) as T;
}

async function mintInstallationToken(): Promise<InstallationToken | null> {
  const id = appId();
  const pem = appPrivateKey();
  if (!id || !pem) {
    console.warn("[github-auth] App mode is on but AXIOM_GITHUB_APP_ID or AXIOM_GITHUB_APP_PRIVATE_KEY is missing; calling GitHub without auth");
    return null;
  }
  const jwt = await appJwt(id, pem);
  let installation = appInstallationId() ?? cachedInstallationId;
  if (!installation) {
    const found = await appRequest<{ id?: number }>(`/orgs/${ORG}/installation`, jwt);
    if (!found.id) throw new Error("GitHub App is not installed on the organization");
    installation = String(found.id);
    cachedInstallationId = installation;
  }
  const minted = await appRequest<{ token?: string; expires_at?: string }>(
    `/app/installations/${installation}/access_tokens`,
    jwt,
    { method: "POST", body: JSON.stringify({ permissions: APP_TOKEN_PERMISSIONS }) }
  );
  const expiresAt = Date.parse(minted.expires_at ?? "");
  if (!minted.token || !Number.isFinite(expiresAt)) throw new Error("GitHub App returned no token");
  mintCount += 1;
  lastMintAt = Date.now();
  console.info(`[github-auth] minted an App installation token, expires ${minted.expires_at}`);
  return { token: minted.token, expiresAt };
}

/** A token still valid for this long is used when a refresh fails. */
const STILL_VALID_MS = 30 * 1000;

function stillValid(nowMs: number): string | null {
  return installationToken && installationToken.expiresAt - STILL_VALID_MS > nowMs ? installationToken.token : null;
}

async function appToken(nowMs = Date.now()): Promise<string | null> {
  if (installationToken && installationToken.expiresAt - REFRESH_MARGIN_MS > nowMs) {
    return installationToken.token;
  }
  if (nowMs < mintBlockedUntil) return stillValid(nowMs);
  mintInFlight ??= mintInstallationToken()
    .catch((error: unknown) => {
      console.warn(`[github-auth] App token mint failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    })
    .then((minted) => {
      if (minted) {
        installationToken = minted;
      } else {
        mintBlockedUntil = Date.now() + MINT_RETRY_MS;
        // A reinstalled App has a new installation id: look it up again.
        if (!appInstallationId()) cachedInstallationId = null;
      }
      return minted;
    })
    .finally(() => {
      mintInFlight = null;
    });
  const minted = await mintInFlight;
  return minted?.token ?? stillValid(Date.now());
}

/**
 * The Authorization header for a GitHub request, or none. In App mode it
 * is the installation token or nothing; the personal token is never read.
 */
export async function githubAuthHeader(): Promise<Record<string, string>> {
  if (isAppModeConfigured()) {
    const token = await appToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }
  const token = legacyToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
