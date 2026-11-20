/**
 * Field-level merging, so several people (and agents) can edit one map at once.
 *
 * Nobody sends the whole map any more. A client diffs the map it last got from
 * the server against what it has now, and sends only that patch; the server
 * lays it over whatever is newest. Two people moving different nodes, or one
 * renaming a node while another moves it, both keep their change. Only an edit
 * to the very same field of the very same node is decided by who saved last.
 *
 * Used on both ends: the server merges incoming patches, and the page uses the
 * same functions to put its own unsaved edits back on top of a newer map.
 */

import type { FlowEdge, FlowNode, Goal, Graph } from "./types.ts";

/** One changed node or edge: fields that got a new value, and fields that were removed. */
export interface EntityChange {
  id: string;
  set?: Record<string, unknown>;
  unset?: string[];
}

export interface EntityPatch<T> {
  /** Created since the base — sent whole. */
  add?: T[];
  change?: EntityChange[];
  remove?: string[];
}

export interface GraphPatch {
  goal?: Partial<Goal>;
  nodes?: EntityPatch<FlowNode>;
  edges?: EntityPatch<FlowEdge>;
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function diffList<T extends { id: string }>(before: T[], after: T[]): EntityPatch<T> | undefined {
  const old = new Map(before.map((x) => [x.id, x]));
  const now = new Map(after.map((x) => [x.id, x]));
  const out: EntityPatch<T> = {};

  for (const [id, b] of now) {
    const a = old.get(id);
    if (!a) { (out.add ??= []).push(b); continue; }
    const set: Record<string, unknown> = {};
    const unset: string[] = [];
    const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
    for (const k of Object.keys(rb)) if (rb[k] !== undefined && !same(ra[k], rb[k])) set[k] = rb[k];
    for (const k of Object.keys(ra)) if (ra[k] !== undefined && rb[k] === undefined) unset.push(k);
    if (Object.keys(set).length || unset.length) {
      const c: EntityChange = { id };
      if (Object.keys(set).length) c.set = set;
      if (unset.length) c.unset = unset;
      (out.change ??= []).push(c);
    }
  }
  for (const id of old.keys()) if (!now.has(id)) (out.remove ??= []).push(id);

  return out.add || out.change || out.remove ? out : undefined;
}

/** What turns `before` into `after`. */
export function diffGraph(before: Graph, after: Graph): GraphPatch {
  const p: GraphPatch = {};
  const goal: Partial<Goal> = {};
  if ((before.goal?.title ?? "") !== (after.goal?.title ?? "")) goal.title = after.goal?.title ?? "";
  if ((before.goal?.detail ?? "") !== (after.goal?.detail ?? "")) goal.detail = after.goal?.detail ?? "";
  if (Object.keys(goal).length) p.goal = goal;
  const n = diffList(before.nodes ?? [], after.nodes ?? []);
  if (n) p.nodes = n;
  const e = diffList(before.edges ?? [], after.edges ?? []);
  if (e) p.edges = e;
  return p;
}

export const isEmptyPatch = (p: GraphPatch | null | undefined): boolean =>
  !p || (!p.goal && !p.nodes && !p.edges);

/** Keys a patch may never write — they would let a client reach into object prototypes. */
const BAD_KEYS = new Set(["__proto__", "constructor", "prototype", "id"]);

function applyList<T extends { id: string }>(list: T[], p: EntityPatch<T> | undefined, sameAs?: (a: T, b: T) => boolean): T[] {
  if (!p) return list;
  let out = list;
  if (Array.isArray(p.remove) && p.remove.length) {
    const gone = new Set(p.remove);
    out = out.filter((x) => !gone.has(x.id));
  }
  const byId = new Map(out.map((x) => [x.id, x]));
  for (const c of Array.isArray(p.change) ? p.change : []) {
    const cur = c && byId.get(c.id) as Record<string, unknown> | undefined;
    if (!cur) continue;   // someone deleted it meanwhile: the delete wins
    if (c.set && typeof c.set === "object") {
      for (const [k, v] of Object.entries(c.set)) if (!BAD_KEYS.has(k)) cur[k] = v;
    }
    for (const k of Array.isArray(c.unset) ? c.unset : []) if (!BAD_KEYS.has(k)) delete cur[k];
  }
  for (const x of Array.isArray(p.add) ? p.add : []) {
    if (!x || typeof x !== "object" || typeof x.id !== "string") continue;
    const cur = byId.get(x.id);
    if (cur) {
      for (const [k, v] of Object.entries(x)) if (!BAD_KEYS.has(k)) (cur as Record<string, unknown>)[k] = v;
      continue;
    }
    if (sameAs && out.some((y) => sameAs(y, x))) continue;   // two people drew the same line
    const fresh = { ...x };
    out.push(fresh);
    byId.set(fresh.id, fresh);
  }
  return out;
}

/**
 * Lay a patch over a map. Returns a new map; the input is not touched.
 *
 * Afterwards the map is made whole again: a line whose end was deleted goes,
 * and anything left inside a box someone else deleted comes up to the top level
 * rather than vanish.
 */
export function applyPatch(g: Graph, p: GraphPatch | null | undefined): Graph {
  const next: Graph = JSON.parse(JSON.stringify({
    goal: g.goal ?? { title: "", detail: "" }, nodes: g.nodes ?? [], edges: g.edges ?? [],
  })) as Graph;
  if (!p) return next;
  if (p.goal && typeof p.goal === "object") {
    if (typeof p.goal.title === "string") next.goal.title = p.goal.title;
    if (typeof p.goal.detail === "string") next.goal.detail = p.goal.detail;
  }
  next.nodes = applyList(next.nodes, p.nodes);
  next.edges = applyList(next.edges, p.edges,
    (a, b) => a.from === b.from && a.to === b.to && (a.parent ?? null) === (b.parent ?? null));
  return tidy(next);
}

/** Drop lines that lost an end; lift orphans to the top level. Mutates and returns `g`. */
export function tidy(g: Graph): Graph {
  const ids = new Set(g.nodes.map((n) => n.id));
  for (const n of g.nodes) if (n.parent && !ids.has(n.parent)) delete n.parent;
  g.edges = g.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  for (const e of g.edges) if (e.parent && !ids.has(e.parent)) delete e.parent;
  return g;
}
