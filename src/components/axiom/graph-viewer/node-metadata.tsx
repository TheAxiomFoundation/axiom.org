"use client";

import { useEffect, useMemo, useState } from "react";
import { CORE_SCHEMA, load } from "js-yaml";
import { LoaderCircle } from "lucide-react";
import { peekReader, readReader } from "./reader-cache";
import { humanizeRuleName, humanizeSource } from "./citations";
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
  const [jurisdiction, path] = root.split(":");
  const url = jurisdiction && path ? ruleSpecBlobUrl(jurisdiction, `${path}.yaml`) : null;
  const name = id.includes("#") ? id.split("#").at(-1) : null;
  if (!url || !name || content === undefined) return url;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^\\s*-?\\s*name:\\s*["']?${escaped}["']?\\s*$`);
  const lines = content.split("\n").flatMap((line, index) => pattern.test(line) ? [index + 1] : []);
  return lines.length === 1 ? `${url}#L${lines[0]}` : url;
}

/** A rule that reads an input: the input has no source of its own, so
 *  its readers' provisions are where the law asks for it. */
export type InputReader = { name: string; source: string | null };

/** One line per reader: the rule's label, then the provision it encodes. */
export function inputReaderLines(readers: InputReader[]): string[] {
  return readers.map(reader => `${humanizeRuleName(reader.name)}${reader.source ? ` · ${humanizeSource(reader.source)}` : ""}`);
}

/** The distinct provisions of the rules that read an input, in reader order. */
export function inputReaderSources(readers: InputReader[]): string[] {
  return [...new Set(readers.flatMap(reader => reader.source ? [humanizeSource(reader.source)] : []))];
}

/** `readers` marks the node as an input (a name that formulas read and no
 *  rule defines) and lists the rules that read it; leave it out for a rule
 *  or a relation. */
export function NodeMetadata({ id, entry = {}, content, readers }: { id: string; entry?: object; content?: string; readers?: InputReader[] }) {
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
  if (readers?.length) rows.push(["Read by", inputReaderLines(readers).join("\n")]);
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
    {readers && <p className="node-metadata-input" data-testid="input-note"><strong>Input.</strong> A fact that you supply{typeof value("entity") === "string" ? <> for the {humanizeRuleName(String(value("entity")).replace(/([a-z])([A-Z])/g, "$1 $2")).toLowerCase()}</> : null}. No rule calculates it{readers.length ? "; the rules below read it" : ""}.</p>}
    {typeof description === "string" && <p className="node-metadata-description">{String(description)}<small>Description from encoding</small></p>}
    {ordered.length > 0 && <dl>{ordered.map(({label,value,wide}) => <div key={label} className={wide ? "node-metadata-wide" : undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {definition === undefined && !failed && <span className="node-metadata-loading" role="status"><LoaderCircle size={14} />Loading metadata…</span>}
    {failed && <p className="node-metadata-note">Encoding metadata could not be loaded. <button onClick={() => { setLoaded(null); setAttempt(value => value + 1); }}>Retry</button></p>}
    {definition !== undefined && !node && !readers && <p className="node-metadata-note">No exact standalone definition was found for this node. Showing available graph metadata.</p>}
    {gitHubUrl && <a className="node-metadata-github" href={gitHubUrl} target="_blank" rel="noreferrer">View encoding on GitHub ↗</a>}
  </section>;
}
