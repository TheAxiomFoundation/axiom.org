"use client";

import { useState, type ReactNode } from "react";
import { humanizeRuleName } from "./citations";

type Field = { name: string; label: string; entity?: string | null; category?: string; order?: number; hint?: string;
  /** How to count the entry. */
  help?: string };
const RELATIONSHIPS_ID = "relationships";

/** A per-request instance kind the scenario allocates instance by instance
 *  (Payment in a (TaxUnit, Payment) relation): its instances, in order,
 *  and how to add or remove one. */
export interface InstanceCollection {
  entity: string;
  /** Scenario keys (`payment_1`, …) in request order. */
  items: string[];
  max: number;
  onAdd: () => void;
  onRemove: (id: string) => void;
}

export function groupHouseholdInputs(fields: Field[]) {
  const buckets = new Map<string, Field[]>();
  for (const field of fields) {
    const category = field.category?.trim() || "";
    buckets.set(category, [...(buckets.get(category) ?? []), field]);
  }
  return [...buckets].sort(([a], [b]) => a ? b ? a.localeCompare(b) : -1 : 1)
    .map(([title, inputs]) => ({ title, fields: inputs.sort((a, b) =>
      (a.order ?? Infinity) - (b.order ?? Infinity) || humanizeRuleName(a.label).localeCompare(humanizeRuleName(b.label)) || a.name.localeCompare(b.name)
    ) }));
}

/** `TaxUnit` → "Tax unit". */
export function entityLabel(entity: string): string {
  return humanizeRuleName(entity.replace(/([a-z])([A-Z])/g, "$1 $2"));
}

/** "Payment" → "Payments", "Family" → "Families". */
export function pluralLabel(label: string): string {
  if (/[^aeiou]y$/i.test(label)) return `${label.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(label)) return `${label}es`;
  return `${label}s`;
}

/** The rule the workspace has selected and the inputs it reads: the Run
 *  form leads with those and, until asked, shows only those. */
export interface InputFocus {
  /** The rule's legal id: a new selection starts narrowed again. */
  id: string;
  label: string;
  names: ReadonlySet<string>;
}

/** Entity composition and answers share one workspace; adding a field is unnecessary. */
export function HouseholdComposer({ fields, members, canAddPeople, running, onAddPerson, onRemovePerson, renderControl, relationships, collections = [], focus = null }: {
  fields: Field[];
  members: string[];
  canAddPeople: boolean;
  running: boolean;
  onAddPerson: () => void;
  onRemovePerson: (id: string) => void;
  renderControl: (field: Field, member: string | null) => ReactNode;
  /** Who belongs to each declared relation — its own composition entry. */
  relationships?: ReactNode;
  /** Per-request instance kinds (payments), each its own branch of
   *  instances with their own answers. */
  collections?: InstanceCollection[];
  /** The selected rule and the inputs it reads (see InputFocus). */
  focus?: InputFocus | null;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // "Show all" belongs to the selection it was chosen for.
  const [showAllFor, setShowAllFor] = useState<string | null>(null);
  const feeds = (field: Field) => Boolean(focus?.names.has(field.name));
  const feedingCount = focus ? fields.filter(feeds).length : 0;
  // A field with a hint is one the program itself asks for: never hidden.
  const kept = fields.filter(field => feeds(field) || field.hint);
  // Narrow only when the selected rule reads some of these inputs and others
  // go: no input it reads means nothing to lead with.
  const narrowing = focus && feedingCount > 0 && kept.length < fields.length ? focus : null;
  const showAll = narrowing !== null && showAllFor === narrowing.id;
  const shownFields = narrowing && !showAll ? kept : fields;
  const keepsMore = kept.length > feedingCount;
  const byKind = new Map(collections.map(collection => [collection.entity, collection]));
  const hasPeople = fields.some(field => field.entity === "Person");
  type Entry = { id: string; label: string; entity: string; member: string | null; inputs: Field[]; onRemove?: () => void };
  const entriesFor = (list: Field[]): Entry[] => {
    const groups = new Map<string, Field[]>();
    for (const field of list) {
      const entity = field.entity || "Unspecified entity";
      groups.set(entity, [...(groups.get(entity) ?? []), field]);
    }
    for (const collection of collections) if (!groups.has(collection.entity)) groups.set(collection.entity, []);
    // Members are composition, not questions: a narrowed form keeps the
    // People branch (a rule can read who belongs) with no Person input.
    if (hasPeople && !groups.has("Person")) groups.set("Person", []);
    return [...groups].flatMap(([entity, inputs]): Entry[] => {
      if (entity === "Person") {
        return [null, ...members].map(member => ({ id: member ?? "person_1", label: member ? `Person ${member.split("_")[1]}` : "Person 1", entity, member, inputs, ...(member ? { onRemove: () => onRemovePerson(member) } : {}) }));
      }
      const collection = byKind.get(entity);
      if (collection) {
        return collection.items.map(item => ({ id: item, label: `${entityLabel(entity)} ${item.split("_").at(-1)}`, entity, member: item, inputs, onRemove: () => collection.onRemove(item) }));
      }
      return [{id: `entity:${entity}`, label: entityLabel(entity), entity, member: null, inputs}];
    });
  };
  // The tree lists what the form shows; search reaches every input.
  const entities = entriesFor(shownFields);
  const allEntities = narrowing && !showAll ? entriesFor(fields) : entities;
  const showingRelationships = Boolean(relationships) && selected === RELATIONSHIPS_ID;
  const current = entities.find(item => item.id === selected) ?? entities.find(item => item.inputs.length > 0) ?? entities[0];
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = tokens.length > 0;
  // When both sets share an entity's list, feeding inputs lead and each set
  // keeps its declared categories.
  const topics = (inputs: Field[]) => {
    const feeding = inputs.filter(feeds);
    const rest = inputs.filter(field => !feeds(field));
    if (!focus || !feeding.length || !rest.length) return groupHouseholdInputs(inputs);
    return [
      ...groupHouseholdInputs(feeding).map(group => ({ ...group, title: group.title || `Feeds ${focus.label}` })),
      ...groupHouseholdInputs(rest).map(group => ({ ...group, title: group.title || "Other inputs" })),
    ];
  };
  const visibleEntities = (searching ? allEntities : showingRelationships ? [] : current ? [current] : []).map(item => ({
    ...item,
    inputs: item.inputs.filter(field => !searching || tokens.every(token =>
      `${item.label} ${item.entity} ${field.name} ${humanizeRuleName(field.label)} ${field.category ?? ""}`.toLowerCase().includes(token)
    )),
  })).filter(item => item.inputs.length > 0);
  const people = entities.filter(item => item.entity === "Person");
  // Feeding inputs of a per-request kind with no instance yet wait on one.
  const waiting = narrowing && !showAll && !entities.some(item => item.inputs.length > 0)
    ? collections.filter(collection => collection.items.length === 0 && shownFields.some(field => field.entity === collection.entity))
    : [];
  const entityRow = (item: Entry) => <div className="household-entity-row" key={item.id}>
    <button type="button" className="household-entity" aria-current={!showingRelationships && current?.id === item.id ? "true" : undefined} onClick={() => {setSelected(item.id); setQuery("");}}>
      <span>{item.label}</span>
    </button>
    {item.onRemove && <button type="button" className="household-remove" disabled={running} aria-label={`Remove ${item.label}`} onClick={item.onRemove}>×</button>}
  </div>;
  const peopleBranch = people.length > 0 && <section className="household-tree-branch" aria-label="People">
    <h4>People</h4>
    {people.map(entityRow)}
    {canAddPeople && <button type="button" className="household-add" disabled={running || members.length >= 11} onClick={onAddPerson}>＋ Add person</button>}
  </section>;
  const collectionBranches = collections.map(collection => {
    const label = entityLabel(collection.entity);
    const plural = pluralLabel(label);
    return <section className="household-tree-branch" key={`kind:${collection.entity}`} aria-label={plural}>
      <h4>{plural}</h4>
      {entities.filter(item => item.entity === collection.entity).map(entityRow)}
      {collection.items.length === 0 && <p className="household-empty">No {plural.toLowerCase()} in this scenario.</p>}
      <button type="button" className="household-add" disabled={running || collection.items.length >= collection.max} onClick={collection.onAdd}>＋ Add {label.toLowerCase()}</button>
    </section>;
  });
  return <div className="household-composer">
    <nav className="household-composition" aria-label="Scenario composition">
      <h3>Entities</h3>
      <div className="household-tree">
        {entities.filter(item => item.entity !== "Person" && !byKind.has(item.entity)).map(item => <section className="household-tree-branch" key={item.id} aria-label={item.label}>
          {entityRow(item)}
        </section>)}
        {peopleBranch}
        {collectionBranches}
        {relationships && <section className="household-tree-branch" aria-label="Relationships">
          <div className="household-entity-row"><button type="button" className="household-entity" aria-current={showingRelationships ? "true" : undefined} onClick={() => {setSelected(RELATIONSHIPS_ID); setQuery("");}}><span>Relationships</span></button></div>
        </section>}
      </div>
    </nav>
    <section className="household-entity-inputs" aria-label={searching ? "Input search results" : showingRelationships ? "Relationship roles panel" : current ? `${current.label} inputs` : "Inputs"}>
      <header><div><h3>{searching ? "Matching inputs" : showingRelationships ? "Relationships" : current?.label ?? "Inputs"}</h3></div>
        <input type="search" aria-label="Find inputs across all entities" placeholder="Find inputs across all entities…" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" className="household-clear-search" onClick={() => setQuery("")}>Clear</button>}
      </header>
      {narrowing && !searching && !showingRelationships && <p className="household-focus-note">
        {showAll
          ? <>Inputs that feed <strong>{narrowing.label}</strong> appear first within each entity.</>
          : <>Showing the {feedingCount === 1 ? "one input that feeds" : `${feedingCount} inputs that feed`} <strong>{narrowing.label}</strong>{keepsMore && ", and what the program itself asks for"}.</>}{" "}
        <button type="button" className="household-focus-toggle" onClick={() => {
          // The panel stays on the entity it shows; only its list changes.
          if (current) setSelected(current.id);
          setShowAllFor(showAll ? null : narrowing.id);
        }}>{showAll ? (keepsMore ? "Show fewer inputs" : feedingCount === 1 ? "Show only that one" : `Show only those ${feedingCount}`) : `Show all ${fields.length} inputs`}</button>
      </p>}
      {visibleEntities.map(item => <section className="household-input-section" key={item.id} aria-label={`${item.label} fields`}>
        {searching && <h4>{item.label}</h4>}
        <div className="household-input-topics">{topics(item.inputs).map((group, index) => <fieldset key={`${index}:${group.title}`} disabled={running} className="household-fields">{group.title && <legend>{group.title}</legend>}{group.fields.map(field => <label key={`${item.id}:${field.name}`}><span>{humanizeRuleName(field.label)}{(field.help ?? field.hint) && <><br /><small className="run-hint">{field.help ?? field.hint}</small></>}</span>{renderControl(field, item.member)}</label>)}</fieldset>)}</div>
      </section>)}
      {showingRelationships && !searching && relationships}
      {!visibleEntities.length && !(showingRelationships && !searching) && <p className="run-hint">{searching ? "No matching inputs across the scenario." : narrowing && !showAll ? (waiting.length > 0 ? `The inputs that feed ${narrowing.label} belong to ${waiting.map(collection => pluralLabel(entityLabel(collection.entity)).toLowerCase()).join(" and ")}; add one to answer them.` : `No ${current?.label ?? "entity"} input feeds ${narrowing.label}.`) : "No inputs are available for this graph."}</p>}
    </section>
  </div>;
}
