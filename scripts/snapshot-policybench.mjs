// Writes src/data/policybench-snapshot.json, the dated PolicyBench figures
// the homepage's section I draws ("AI models").
//
// Run: bun scripts/snapshot-policybench.mjs
//      bun scripts/snapshot-policybench.mjs --file <dashboard-data.json>
//
// PolicyBench (PolicyEngine/policybench) publishes its whole dashboard
// payload as one GitHub release asset, about 165 MB, and records the
// current one in app/src/data.artifact.json with its sha256. This script
// reads that pointer, downloads the asset (or takes --file), checks the
// hash, and keeps only the few numbers the homepage shows:
//
// - each model's exact-match score over every scored output, the figure
//   PolicyBench's own leaderboard ranks by (modelStats[].exact);
// - for the households whose PolicyEngine reference SNAP amount is above
//   $0 (leaving out any household where PolicyBench also accepts $0), how
//   many of each model's SNAP answers PolicyBench marks within 10%
//   (scenarioPredictions[household].snap[model].within10pct), and how many
//   answers were $0 or less.
//
// The homepage states these with the snapshot date, so rerun this when
// PolicyBench publishes a new release and read the copy in
// src/components/landing/the-gap-section.tsx against the new numbers.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const RAW = "https://raw.githubusercontent.com/PolicyEngine/policybench/main";
const OUT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "data",
  "policybench-snapshot.json",
);

// Mirrors getProviderForModel and PROVIDER_LABELS in PolicyBench's
// app/src/modelMeta.ts.
const MAKERS = [
  [/^claude-/, "Anthropic"],
  [/^deepseek-/, "DeepSeek"],
  [/^gemini-/, "Google"],
  [/^(glm-|ox-alpha$)/, "Z.ai"],
  [/^gpt-/, "OpenAI"],
  [/^grok-/, "xAI"],
  [/^kimi-/, "Moonshot AI"],
  [/^minimax-/, "MiniMax"],
  [/^muse-/, "Meta"],
  [/^qwen/, "Alibaba"],
  [/^ergo-/, "Amazon"],
  [/^inkling/, "Thinking Machines"],
];
const makerOf = (id) => MAKERS.find(([re]) => re.test(id))?.[1] ?? null;

async function text(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

const fileArg = process.argv.indexOf("--file");
const pointer = JSON.parse(await text(`${RAW}/app/src/data.artifact.json`));

let bytes;
if (fileArg > -1) {
  bytes = await readFile(process.argv[fileArg + 1]);
} else {
  console.log(`Downloading ${pointer.url} (${Math.round(pointer.bytes / 1e6)} MB)`);
  const res = await fetch(pointer.url);
  if (!res.ok) throw new Error(`${pointer.url}: HTTP ${res.status}`);
  bytes = Buffer.from(await res.arrayBuffer());
}
const sha256 = createHash("sha256").update(bytes).digest("hex");
if (sha256 !== pointer.sha256) {
  throw new Error(`sha256 ${sha256} does not match the pointer's ${pointer.sha256}`);
}

// "slug": "Display name" pairs inside MODEL_LABELS.
const meta = await text(`${RAW}/app/src/modelMeta.ts`);
const labelBlock = meta.slice(meta.indexOf("export const MODEL_LABELS"));
const labels = Object.fromEntries(
  [...labelBlock.slice(0, labelBlock.indexOf("};")).matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map(
    (m) => [m[1], m[2]],
  ),
);

const us = JSON.parse(bytes.toString("utf8")).countries.us;
const predictions = us.scenarioPredictions;

// Households that qualify for SNAP: a scored reference amount above $0. Where
// PolicyBench also accepts $0, a household may not qualify, so it is left out.
const zeroAccepted = new Set(
  (us.referenceReadings ?? [])
    .filter((reading) => (reading.acceptedValues?.snap ?? []).some((amount) => amount <= 0))
    .map((reading) => reading.scenarioId),
);
const qualifying = Object.keys(predictions).filter(
  (household) =>
    !zeroAccepted.has(household) &&
    Object.values(predictions[household].snap ?? {}).some(
      (answer) => answer.scored && (answer.groundTruth ?? 0) > 0,
    ),
);

const models = us.modelStats
  .map((stat) => {
    let answers = 0;
    let within10 = 0;
    let saidZero = 0;
    for (const household of qualifying) {
      const answer = predictions[household].snap[stat.model];
      if (!answer?.scored) continue;
      answers += 1;
      if (answer.parsed === false || answer.prediction == null) continue;
      if (answer.within10pct >= 100) within10 += 1;
      if (answer.prediction <= 0) saidZero += 1;
    }
    return {
      id: stat.model,
      label: labels[stat.model] ?? stat.model,
      maker: makerOf(stat.model),
      exact: Math.round(stat.exact * 10) / 10,
      snap: { answers, within10, saidZero },
    };
  })
  .sort((a, b) => b.exact - a.exact);

const sum = (pick) => models.reduce((total, model) => total + pick(model), 0);
const date = pointer.tag.match(/(\d{4})(\d{2})(\d{2})$/);

const snapshot = {
  source: {
    name: "PolicyBench, by PolicyEngine",
    href: "https://policybench.org",
    release: pointer.tag,
    asset: pointer.url,
    sha256: pointer.sha256,
  },
  snapshotDate: `${date[1]}-${date[2]}-${date[3]}`,
  counts: {
    models: models.length,
    households: Object.keys(us.scenarios).length,
    outputs: us.programStats.length,
  },
  snap: {
    qualifyingHouseholds: qualifying.length,
    answers: sum((m) => m.snap.answers),
    within10: sum((m) => m.snap.within10),
    saidZero: sum((m) => m.snap.saidZero),
  },
  models,
};

await writeFile(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `${OUT}: ${snapshot.counts.models} models, ${snapshot.snap.qualifyingHouseholds} qualifying households, ` +
    `${snapshot.snap.within10}/${snapshot.snap.answers} SNAP answers within 10%, snapshot ${snapshot.snapshotDate}`,
);
