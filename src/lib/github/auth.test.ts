// @vitest-environment node
import { createVerify, generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_TOKEN_PERMISSIONS,
  appJwt,
  appTokenMintCount,
  githubAuthHeader,
  githubAuthMode,
  invalidateAppToken,
  resetGitHubAuth,
} from "./auth";
import { githubClientStats, githubGraphql, githubJson, githubRequestHeaders, resetGitHubClient } from "./client";
import { gitHubApiHeaders } from "@/lib/axiom/repo-map";
import { readWorkflow } from "@/lib/axiom/workflow-health";

const PERSONAL = "personal-token-value";
const { privateKey: PKCS1_PEM, publicKey: PUBLIC_PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const { privateKey: PKCS8_PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A GitHub double: App endpoints mint "app-token-N"; everything else answers {}. */
function stubGitHub(options: { mintStatus?: number; expiresInMs?: number } = {}) {
  let minted = 0;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/orgs/TheAxiomFoundation/installation")) return json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens")) {
      if (options.mintStatus) return json({ message: "no" }, options.mintStatus);
      minted += 1;
      return json({
        token: `app-token-${minted}`,
        expires_at: new Date(Date.now() + (options.expiresInMs ?? 3_600_000)).toISOString(),
        body: init?.body,
      });
    }
    if (url.endsWith("/graphql")) return json({ data: { ok: true } });
    if (url.includes("/actions/workflows/") && url.includes("/runs")) return json({ total_count: 0, workflow_runs: [] });
    return json({ state: "active" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sentAuthorizations(fetchMock: ReturnType<typeof stubGitHub>): string[] {
  return fetchMock.mock.calls.map(([, init]) => (init?.headers as Record<string, string> | undefined)?.Authorization ?? "");
}

beforeEach(() => {
  vi.stubEnv("AXIOM_GITHUB_TOKEN", PERSONAL);
  vi.stubEnv("GITHUB_TOKEN", PERSONAL);
  vi.stubEnv("GH_TOKEN", PERSONAL);
  vi.stubEnv("AXIOM_GITHUB_APP_ID", "");
  vi.stubEnv("AXIOM_GITHUB_APP_PRIVATE_KEY", "");
  vi.stubEnv("AXIOM_GITHUB_APP_INSTALLATION_ID", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function appModeOn(pem = PKCS1_PEM) {
  vi.stubEnv("AXIOM_GITHUB_APP_ID", "123456");
  // Stored the way a single-line environment value carries a PEM.
  vi.stubEnv("AXIOM_GITHUB_APP_PRIVATE_KEY", pem.replaceAll("\n", "\\n"));
}

describe("switch off (no App variable)", () => {
  it("behaves as before: the personal token, first of the three variables", async () => {
    expect(githubAuthMode()).toBe("token");
    expect(await githubAuthHeader()).toEqual({ Authorization: `Bearer ${PERSONAL}` });
    vi.stubEnv("AXIOM_GITHUB_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GH_TOKEN", "");
    expect(githubAuthMode()).toBe("none");
    expect(await githubAuthHeader()).toEqual({});
  });
});

describe("switch on (App variables set)", () => {
  it("signs a JWT that verifies with the App's public key (PKCS#1 and PKCS#8 keys)", async () => {
    const jwt = await appJwt("123456", PKCS1_PEM, 1_800_000_000_000);
    const [header, payload, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({
      iat: 1_800_000_000 - 60,
      exp: 1_800_000_000 + 540,
      iss: "123456",
    });
    const verify = createVerify("RSA-SHA256");
    verify.update(`${header}.${payload}`);
    expect(verify.verify(PUBLIC_PEM, Buffer.from(signature, "base64url"))).toBe(true);
    await expect(appJwt("123456", PKCS8_PEM)).resolves.toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it("mints one read-only installation token and reuses it until shortly before expiry", async () => {
    appModeOn();
    const fetchMock = stubGitHub();
    expect(githubAuthMode()).toBe("app");
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    expect(appTokenMintCount()).toBe(1);
    const mint = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/access_tokens"));
    expect(JSON.parse(String(mint?.[1]?.body))).toEqual({ permissions: APP_TOKEN_PERMISSIONS });
    expect(Object.values(APP_TOKEN_PERMISSIONS).every((level) => level === "read")).toBe(true);
    const appCall = (mint?.[1]?.headers as Record<string, string>).Authorization;
    expect(appCall).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/); // the JWT, not a token
  });

  it("mints again when the token is within five minutes of expiry", async () => {
    appModeOn();
    stubGitHub({ expiresInMs: 4 * 60 * 1000 });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-2" });
  });

  it("never sends the personal token on any code path, also when minting fails", async () => {
    for (const mintStatus of [undefined, 401]) {
      vi.unstubAllGlobals();
      resetGitHubAuth();
      resetGitHubClient();
      appModeOn();
      const fetchMock = stubGitHub({ mintStatus });
      await githubAuthHeader();
      await githubRequestHeaders();
      await gitHubApiHeaders();
      await githubJson("https://api.github.com/repos/TheAxiomFoundation/axiom-encode/contents/queues");
      await githubJson("https://raw.githubusercontent.com/TheAxiomFoundation/rulespec-us/main/x.json");
      await githubGraphql("query { a }").catch(() => null);
      await readWorkflow({ repo: "axiom-corpus", file: "publish.yml", label: "x", does: "y" });
      const sent = sentAuthorizations(fetchMock);
      expect(sent.length).toBeGreaterThan(3);
      expect(sent.some((value) => value.includes(PERSONAL))).toBe(false);
      if (mintStatus) {
        // Mint failed: the reads went out with no Authorization at all.
        expect(sent.filter((value) => value.startsWith("Bearer app-token"))).toEqual([]);
      } else {
        expect(sent.filter((value) => value === "Bearer app-token-1").length).toBeGreaterThan(3);
      }
    }
  });

  it("keeps a still-valid token when a refresh fails, and mints again after a 401", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-18T12:00:00Z"), toFake: ["Date"] });
    appModeOn();
    stubGitHub({ expiresInMs: 4 * 60 * 1000 });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    // Inside the refresh margin the mint now fails: the old token is still good for minutes.
    stubGitHub({ mintStatus: 500 });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    // GitHub refuses it right after the mint: ignored (a new token can briefly read as unknown).
    const fetchMock = stubGitHub();
    fetchMock.mockImplementationOnce(async () => new Response("{}", { status: 401 }));
    await expect(githubJson("https://api.github.com/repos/o/r")).rejects.toThrow(/401/);
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    // Refused again after the gap (revoked): dropped, and the next read mints a new one.
    vi.setSystemTime(new Date("2026-12-18T12:00:11Z"));
    fetchMock.mockImplementationOnce(async () => new Response("{}", { status: 401 }));
    await expect(githubJson("https://api.github.com/repos/o/r2")).rejects.toThrow(/401/);
    // The new double numbers its tokens from 1 again: this is the second mint.
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    expect(appTokenMintCount()).toBe(2);
    // The installation was looked up again (the App may have been reinstalled).
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/installation"))).toHaveLength(1);
  });

  it("does not drop the current token for a 401 to an older token", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-18T12:00:00Z"), toFake: ["Date"] });
    appModeOn();
    stubGitHub();
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    vi.setSystemTime(new Date("2026-12-18T12:10:00Z"));
    invalidateAppToken("an-older-token");
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    invalidateAppToken("app-token-1");
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-2" });
  });

  it("does not stop authenticated reads for an anonymous rate-limit answer", async () => {
    appModeOn();
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).includes("/access_tokens") || String(input).endsWith("/installation")
        ? new Response("{}", { status: 500 })
        : new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
            status: 403,
            headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3000) },
          })
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(githubJson("https://api.github.com/repos/o/r")).rejects.toThrow(/403/);
    expect(githubClientStats().blockedUntil).toBe(0);
  });

  it("stops using a token 30 seconds before it expires when refreshes fail", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-18T12:00:00Z"), toFake: ["Date"] });
    appModeOn();
    stubGitHub({ expiresInMs: 60 * 1000 });
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    stubGitHub({ mintStatus: 500 });
    vi.setSystemTime(new Date("2026-12-18T12:00:20Z"));
    expect(await githubAuthHeader()).toEqual({ Authorization: "Bearer app-token-1" });
    vi.setSystemTime(new Date("2026-12-18T12:00:31Z"));
    expect(await githubAuthHeader()).toEqual({});
  });

  it("is on when only one App variable is set (a half-configured App never falls back)", async () => {
    vi.stubEnv("AXIOM_GITHUB_APP_ID", "123456");
    const fetchMock = stubGitHub();
    expect(githubAuthMode()).toBe("app");
    expect(await githubAuthHeader()).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("one reader of the personal token variables", () => {
  it("no server file other than src/lib/github/auth.ts reads them", () => {
    const root = path.resolve(__dirname, "../..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const text = readFileSync(full, "utf8");
          const names = "(AXIOM_GITHUB_TOKEN|GITHUB_TOKEN|GH_TOKEN)";
          const direct = new RegExp(`process\\.env(\\.|\\[\\s*["'\`])${names}\\b`);
          const destructured = new RegExp(`\\{[^}]*\\b${names}\\b[^}]*\\}\\s*=\\s*process\\.env`);
          if (direct.test(text) || destructured.test(text)) {
            offenders.push(path.relative(root, full));
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([path.join("lib", "github", "auth.ts")]);
  });
});
