"use client";

import { useEffect, useMemo, useState } from "react";
import { CORE_SCHEMA, load } from "js-yaml";
import { LoaderCircle } from "lucide-react";
import { peekReader, readReader } from "./reader-cache";
import { humanizeRuleName } from "./citations";
import { ruleSpecBlobUrl } from "@/lib/axiom/repo-map";

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : null;
const present = (value: unknown) => value !== null && value !== undefined && value !== "";
const text = (value: unknown): string => typeof value === "string" ? value : JSON.stringify(value);

export function selectedMetadata(content: string, id: string): Fields | null {
  const name = id.includes("#") ? id.split("#").at(-1) : null;
  if (!name) return null;
  try {
    const doc = record(load(content, { schema: CORE_SCHEMA }));
    // Only an exact, unique definition belongs to this node. Never use the
    // enclosing module summary or a similarly named sibling as its description.
    const matches = [doc?.rules, doc?.inputs, doc?.relations].flatMap(items => Array.isArray(items) ? items.filter(item => record(item)?.name === name) : []);
    return matches.length === 1 ? record(matches[0]) : null;
  } catch { return null; }
}

/** The published file on GitHub, anchored to the rule's line when the mirror text pins it to exactly one. */
export function encodingGitHubUrl(root: string, id: string, content?: string): string | null {
  const colon = root.indexOf(":"); // the first one: a path can hold another ("statutes/47:297/4")
  const path = root.slice(colon + 1);
  const url = colon > 0 && path ? ruleSpecBlobUrl(root.slice(0, colon), `${path}.yaml`) : null;
  const name = id.includes("#") ? id.split("#").at(-1) : null;
  if (!url || !name || content === undefined) return url;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^\\s*-?\\s*name:\\s*["']?${escaped}["']?\\s*$`);
  const lines = content.split("\n").flatMap((line, index) => pattern.test(line) ? [index + 1] : []);
  return lines.length === 1 ? `${url}#L${lines[0]}` : url;
}

export function NodeMetadata({ id, entry = {}, content }: { id: string; entry?: object; content?: string }) {
  const fallback = entry as Fields;
  const root = typeof fallback.fileLegalId === "string" ? fallback.fileLegalId : id.split("#")[0];
  const url = `/api/axiom/rulespec?root=${encodeURIComponent(root)}`;
  const [loaded, setLoaded] = useState<{url: string; content?: string; failed?: boolean} | null>(null);
  const [attempt, setAttempt] = useState(0);
  const cached = peekReader(url) as { content?: string } | undefined;
  const definition = content ?? cached?.content ?? (loaded?.url === url ? loaded.content : undefined);
  const failed = loaded?.url === url && loaded.failed;
  useEffect(() => {
    if (content !== undefined) return;
    let cancelled = false;
    readReader(url).then(value => {
      const source = (value as {content?: unknown})?.content;
      if (!cancelled) setLoaded({url, content: typeof source === "string" ? source : undefined, failed: typeof source !== "string"});
    }).catch(() => { if (!cancelled) setLoaded({url, failed:true}); });
    return () => { cancelled = true; };
  }, [url, content, attempt]);
  const node = useMemo(() => definition === undefined ? null : selectedMetadata(definition, id), [definition, id]);
  const metadata = record(node?.metadata);
  const description = [node?.description, node?.summary, metadata?.description, metadata?.summary].find(value => typeof value === "string" && value.trim());
  const value = (key: string) => node?.[key] ?? fallback[key];
  const rows: Array<[string, unknown]> = [
    ["Entity", value("entity")], ["Value type", value("dtype")], ["Unit", value("unit")], ["Period", value("period")],
    ["Declared default", node?.default], ["Allowed choices", node?.choices ?? node?.enum ?? metadata?.choices],
    ["Source", value("source")], ["Verification status", fallback.certificationStatus],
    ["Certificate", fallback.certificateId], ["Incomplete by declaration", fallback.incompleteByDeclaration],
  ];
  const versions = Array.isArray(node?.versions) ? node.versions.map(record).filter((item): item is Fields => !!item) : [];
  const dates = versions.filter(version => present(version.effective_from) || present(version.effective_to));
  const relation = record(node?.data_relation);
  if (relation) rows.push(["Relationship", relation.predicate], ["Arity", relation.arity]);
  if (dates.length > 0) rows.push(["Encoded effective dates", dates.map(version => `${present(version.effective_from) ? text(version.effective_from) : "Start unspecified"}${present(version.effective_to) ? ` to ${text(version.effective_to)}` : " · no end specified"}`).join("\n")]);
  // Short facts pair up across the grid; a long value takes a whole row so it
  // wraps in its own cell rather than squeezing beside a neighbour. Short rows
  // come first so reading order and visual order stay the same.
  const visible = rows.filter(([,value]) => present(value)).map(([label,value]) => ({ label, value: text(value), wide: text(value).split("\n").some(line => line.length > 16) }));
  const ordered = [...visible.filter(row => !row.wide), ...visible.filter(row => row.wide)];
  const gitHubUrl = encodingGitHubUrl(root, id, node ? definition : undefined);
  return <section className="node-metadata" aria-label="Details">
    <h3>Details</h3>
    {typeof description === "string" && <p className="node-metadata-description">{String(description)}<small>Description from encoding</small></p>}
    {ordered.length > 0 && <dl>{ordered.map(({label,value,wide}) => <div key={label} className={wide ? "node-metadata-wide" : undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {definition === undefined && !failed && <span className="node-metadata-loading" role="status"><LoaderCircle size={14} />Loading metadata…</span>}
    {failed && <p className="node-metadata-note">Encoding metadata could not be loaded. <button onClick={() => { setLoaded(null); setAttempt(value => value + 1); }}>Retry</button></p>}
    {definition !== undefined && !node && <p className="node-metadata-note">No exact standalone definition was found for this node. Showing available graph metadata.</p>}
    {gitHubUrl && <a className="node-metadata-github" href={gitHubUrl} target="_blank" rel="noreferrer">View encoding on GitHub ↗</a>}
  </section>;
}
