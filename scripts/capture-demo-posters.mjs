// Regenerates the static demo-thumb posters in public/demo-posters.
//
// Run: bun run posters:capture
// Prerequisite (one-time): bunx playwright install chromium
//
// Every surface the landing-demo-thumb pattern can embed live is
// captured at a 1440x810 layout viewport (the width the 0.2-scale
// thumb implies on a ~288px card) with deviceScaleFactor 0.5, so the
// PNGs land at 720x405 — 2x for the ~350px-wide rendered thumbs.
// Capture waits for network idle plus a settle delay so reveal
// animations and fonts finish; the app surface also dismisses its
// first-visit tour so the poster shows the graph, not the modal.
//
// "graph" is one provision's rule graph in the app at full size
// (1440x810), for the homepage's graph section, which shows it about
// 700px wide. `bun run posters:capture graph` captures one surface by name.
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Keep in sync with the DemoThumb call sites
// (src/components/landing/applications-section.tsx and
// src/components/landing/graph-section.tsx) and with the demo cards on
// src/app/about/page.tsx, which show the chatbot, workflow, snap and
// microsim posters.
const SURFACES = [
  ["gallery", "https://axiom-demo-shell.vercel.app/demos/"],
  ["workflow", "https://co-snap-workflow-checker.vercel.app/"],
  ["chatbot", "https://axiom.org/chatbot"],
  ["snap", "https://axiom.org/snap"],
  ["microsim", "https://axiom.org/microsim"],
  ["app", "https://axiom.org/app"],
  ["graph", "https://axiom.org/app?compose=us:statutes/7/2017/a", 1],
];
const only = process.argv[2];

const outDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "public",
  "demo-posters",
);

const browser = await chromium.launch();
const contexts = new Map();
const contextAt = async (scale) => {
  if (!contexts.has(scale)) {
    contexts.set(
      scale,
      await browser.newContext({
        viewport: { width: 1440, height: 810 },
        deviceScaleFactor: scale,
      }),
    );
  }
  return contexts.get(scale);
};

let failures = 0;

for (const [name, url, scale = 0.5] of SURFACES) {
  if (only && name !== only) continue;
  const page = await (await contextAt(scale)).newPage();
  // Never overwrite a good poster with an error capture: the
  // navigation itself must produce a 2xx document, fail-closed on
  // anything else — timeouts included, since a timeout here means
  // the document never loaded. Only the separate settle-to-idle wait
  // below may time out and still capture: by then the document is
  // loaded and the network is merely chatty.
  let response;
  try {
    response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
  } catch (err) {
    console.error(
      `${name}: navigation failed (${err?.message ?? err}) — keeping the existing poster`,
    );
    failures += 1;
    await page.close().catch(() => {});
    continue;
  }
  if (!response || !response.ok()) {
    console.error(
      `${name}: ${response ? `HTTP ${response.status()}` : "no document response"} from ${url} — keeping the existing poster`,
    );
    failures += 1;
    await page.close().catch(() => {});
    continue;
  }
  try {
    // Only idle expiry may proceed to capture here — any other
    // rejection (page crash, close, frame detachment) is a failed
    // surface, and so is a failure anywhere in the capture tail:
    // one bad surface must not abort the rest of the batch.
    try {
      await page.waitForLoadState("networkidle", { timeout: 30000 });
    } catch (err) {
      if (err?.name !== "TimeoutError") throw err;
      console.warn(`${name}: network never idled; capturing anyway`);
    }
    await page.waitForTimeout(6000);
    if (name === "app" || name === "graph") {
      // The first-visit tour modal covers the graph; dismiss via its
      // skip control, falling back to Escape.
      const dismissed = await page
        .getByText(/skip/i)
        .first()
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (!dismissed) await page.keyboard.press("Escape");
      await page.waitForTimeout(3000);
      if (await page.getByText("Welcome to the graph").isVisible().catch(() => false)) {
        console.warn("app: tour modal still visible — poster will include it");
      }
    }
    const file = path.join(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    console.log(`${name}: ${url} -> ${file}`);
  } catch (err) {
    console.error(
      `${name}: capture failed (${err?.message ?? err}) — keeping the existing poster`,
    );
    failures += 1;
  }
  await page.close().catch(() => {});
}

await browser.close();

if (failures > 0) {
  console.error(`${failures} surface(s) skipped — their posters are unchanged`);
  process.exit(1);
}
