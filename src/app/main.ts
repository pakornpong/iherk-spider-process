/* ============================================================
   Spider Process — flow map that people and Claude edit together
   ============================================================ */

import type {
  ActivityItem, AiResponse, BoardMeta, EdgeHue, EdgeSide as Side, FlowEdge, FlowNode,
  Graph, GraphInput, HealthResponse, NodeKind, NodeStatus, Op, PatchRequest, Peer, StoredGraph,
} from "../shared/types.ts";
import { applyPatch, diffGraph, isEmptyPatch, tidy as tidyGraph, type GraphPatch } from "../shared/merge.ts";

/* ---------- the bits of window.claude this page uses ---------- */

interface DocSnapshot {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}
interface DocRef {
  set(data: Record<string, unknown>): Promise<void>;
  onSnapshot(next: (s: DocSnapshot) => void, error?: (e: unknown) => void): () => void;
}
interface ClaudeDb { doc(path: string): DocRef }
interface ClaudeUser {
  id(): Promise<string | null>;
  me(): Promise<{ name?: string } | null>;
  can(name: string): Promise<boolean | null>;
  profiles(ids: string[]): Promise<Record<string, { name?: string }>>;
}
interface SampleOptions { signal?: AbortSignal; cache?: boolean; modelTier?: string }
interface ClaudeSample { json<T>(prompt: string, opts?: SampleOptions): Promise<T> }
type CapabilityName = "db" | "user" | "sample";
declare global {
  interface Window {
    claude?: { use(name: CapabilityName): Promise<unknown> };
  }
}

/* ---------- shapes ---------- */

type Shape = "pill" | "rect" | "diamond" | "gate" | "doc";
interface KindSpec { label: string; w: number; h: number; shape: Shape; hue: EdgeHue }

const KINDS: Record<NodeKind, KindSpec> = {
  project: { label: "โปรเจค",        w: 216, h: 76,  shape: "rect",    hue: "violet" },
  module:  { label: "โมดูล",         w: 192, h: 64,  shape: "rect",    hue: "cyan" },
  function:{ label: "ฟังก์ชัน",      w: 176, h: 52,  shape: "rect",    hue: "mint" },
  input:   { label: "อินพุต",        w: 150, h: 44,  shape: "pill",    hue: "violet" },
  output:  { label: "เอาต์พุต",      w: 150, h: 44,  shape: "pill",    hue: "amber" },
  start:   { label: "เริ่ม",         w: 142, h: 44,  shape: "pill",    hue: "mint" },
  process: { label: "งาน",           w: 192, h: 66,  shape: "rect",    hue: "cyan" },
  decision:{ label: "ตัดสินใจ",      w: 112, h: 112, shape: "diamond", hue: "amber" },
  gateway: { label: "จุดรวม/แยก",    w: 54,  h: 54,  shape: "gate",    hue: "violet" },
  data:    { label: "ข้อมูล/เอกสาร", w: 180, h: 62,  shape: "doc",     hue: "violet" },
  end:     { label: "จบ",            w: 142, h: 44,  shape: "pill",    hue: "rose" },
};
const STATUSES: Record<NodeStatus, { label: string; hue: string }> = {
  idea:   { label: "ไอเดีย",    hue: "fg-3" },
  todo:   { label: "รอเริ่ม",   hue: "fg-2" },
  doing:  { label: "กำลังทำ",   hue: "cyan" },
  blocked:{ label: "ติดปัญหา",  hue: "rose" },
  done:   { label: "เสร็จแล้ว", hue: "mint" },
};
const EDGE_HUES: EdgeHue[] = ["cyan", "amber", "mint", "violet", "rose"];
const HUE_LABELS: Record<EdgeHue, string> = { cyan: "ฟ้า", amber: "ส้ม", mint: "เขียว", violet: "ม่วง", rose: "ชมพู" };
const COLW = 262, ROWH = 118;

const isKind = (v: unknown): v is NodeKind => typeof v === "string" && v in KINDS;

/** What a new child of this node should be, so a breakdown keeps going down a level. */
const CHILD_KIND: Partial<Record<NodeKind, NodeKind>> = {
  project: "module",
  module: "module",     // a module nests into modules; switch one to ฟังก์ชัน when it is a leaf
  function: "function",
};
const CHILD_LABEL: Partial<Record<NodeKind, string>> = {
  project: "เพิ่มโมดูลย่อย",
  module: "เพิ่มโมดูลย่อย",
  function: "เพิ่มฟังก์ชันย่อย",
};
const isStatus = (v: unknown): v is NodeStatus => typeof v === "string" && v in STATUSES;

const SAMPLE: Graph = {
  goal: { title: "เปิดตัวฟีเจอร์ใหม่", detail: "ตั้งแต่รับโจทย์จนปล่อยขึ้นใช้งานจริง" },
  nodes: ([
    { id:"n1", title:"รับโจทย์จากลูกค้า", detail:"สรุปสิ่งที่ลูกค้าอยากได้และกรอบเวลา", kind:"start",   status:"done",  owner:"ฝ่ายขาย" },
    { id:"n2", title:"รวบรวมความต้องการ", detail:"แตกโจทย์เป็นรายการงานที่ทำได้จริง", kind:"process", status:"done",  owner:"PO" },
    { id:"n3", title:"ออกแบบหน้าจอ",      detail:"ร่าง flow และหน้าจอหลักให้ทีมเห็นภาพเดียวกัน", kind:"process", status:"doing", owner:"ดีไซเนอร์" },
    { id:"n4", title:"ออกแบบฐานข้อมูล",   detail:"กำหนดตารางและ API ที่ต้องมี", kind:"process", status:"doing", owner:"สถาปนิกระบบ" },
    { id:"n5", title:"รวมแบบที่ออกไว้",   detail:"ตรวจว่าหน้าจอกับหลังบ้านคุยกันรู้เรื่อง", kind:"gateway", status:"todo",  owner:"" },
    { id:"n6", title:"พัฒนาหน้าบ้าน",     detail:"ทำหน้าจอตามแบบที่ผ่านแล้ว", kind:"process", status:"todo",  owner:"ทีม Frontend" },
    { id:"n7", title:"พัฒนาหลังบ้าน",     detail:"ทำ API และงานเบื้องหลัง", kind:"process", status:"todo",  owner:"ทีม Backend" },
    { id:"n8", title:"รวมโค้ดและทดสอบรวม", detail:"ต่อหน้าบ้านกับหลังบ้านเข้าด้วยกัน", kind:"gateway", status:"todo", owner:"" },
    { id:"n9", title:"ผ่าน QA ไหม",       detail:"ทดสอบตามเคสที่เตรียมไว้ทั้งหมด", kind:"decision", status:"todo", owner:"ทีม QA" },
    { id:"n10",title:"แก้บั๊กที่เจอ",      detail:"ไล่แก้แล้วส่งกลับไปทดสอบใหม่", kind:"process", status:"todo", owner:"ทีมพัฒนา" },
    { id:"n11",title:"รายงานผลทดสอบ",     detail:"สรุปผลให้ผู้เกี่ยวข้องอนุมัติ", kind:"data",    status:"todo", owner:"ทีม QA" },
    { id:"n12",title:"ปล่อยขึ้นใช้งานจริง", detail:"ขึ้นระบบจริงและเฝ้าดู 24 ชั่วโมงแรก", kind:"end", status:"todo", owner:"ทีม DevOps" },
  ] as Array<Omit<FlowNode, "x" | "y">>).map((n) => ({ ...n, x: 0, y: 0 })),
  edges: [
    { id:"e1", from:"n1", to:"n2", label:"" },
    { id:"e2", from:"n2", to:"n3", label:"" },
    { id:"e3", from:"n2", to:"n4", label:"" },
    { id:"e4", from:"n3", to:"n5", label:"" },
    { id:"e5", from:"n4", to:"n5", label:"" },
    { id:"e6", from:"n5", to:"n6", label:"" },
    { id:"e7", from:"n5", to:"n7", label:"" },
    { id:"e8", from:"n6", to:"n8", label:"" },
    { id:"e9", from:"n7", to:"n8", label:"" },
    { id:"e10",from:"n8", to:"n9", label:"" },
    { id:"e11",from:"n9", to:"n10",label:"ไม่ผ่าน" },
    { id:"e12",from:"n10",to:"n8", label:"แก้แล้ว" },
    { id:"e13",from:"n9", to:"n11",label:"ผ่าน" },
    { id:"e14",from:"n11",to:"n12",label:"" },
  ],
};

/* ---------- small helpers ---------- */

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e as T;
}
const SVGNS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number>;
function el<K extends keyof SVGElementTagNameMap>(name: K, a?: Attrs): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, name) as SVGElementTagNameMap[K];
  if (a) for (const k in a) e.setAttribute(k, String(a[k]));
  return e;
}
const uid = (p: string): string => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o)) as T;
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

interface Point { x: number; y: number }

/* ---------- state ---------- */

let G: Graph = { goal: { title: "", detail: "" }, nodes: [], edges: [] };
/** Every picked node. `selected` is the one the inspector details — only when exactly one is picked. */
let pickedNodes = new Set<string>();
let selected: string | null = null, selectedEdge: string | null = null;
let hoverNode: string | null = null, hoverEdge: string | null = null;
let view = { x: 0, y: 0, k: 1 };
let undoStack: string[] = [], redoStack: string[] = [];
let loaded = false, readOnly = false;
const CLIENT = uid("c");

let db: ClaudeDb | null = null, userCap: ClaudeUser | null = null, sampleCap: ClaudeSample | null = null;
let backend: HealthResponse | null = null;  // set when this page is served by the Node server
let boardId: string | null = null;          // the project file currently open
let boardName = "";
const LAST_BOARD = "spider-process:board";
let dirty = false;                          // local edits not written yet — don't let a poll overwrite them
let myId: string | null = null, myName = "";
let activity: ActivityItem[] = [];
const nameCache = new Map<string, string>();

/* several people on one board (Node server only) */
let baseRev = 0;                            // the server revision `lastSaved` is a copy of
let pendingLog: ActivityItem[] = [];        // activity lines the server has not got yet
let peers: Peer[] = [];                     // everyone else with this board open
let events: EventSource | null = null;      // pushes "changed" and "who is here"
let holdInspector = false;                  // a remote update must not wipe what someone is typing
let sentSel: string | null = null;          // the pick others were last told about
const ME_KEY = "spider-process:me", NAME_KEY = "spider-process:name";

/* ---------- geometry ---------- */

function kindOf(n: FlowNode): KindSpec { return KINDS[n.kind] ?? KINDS.process; }
function boxOf(n: FlowNode): { w: number; h: number } { const k = kindOf(n); return { w: k.w, h: k.h }; }
const SIDE_DIR: Record<Side, Point> = {
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 },
};

/**
 * Which side each end of an edge should attach to, from where the two nodes
 * actually sit — so dragging a node re-attaches its lines instead of making
 * them loop around a fixed point.
 */
function sidesFor(a: FlowNode, b: FlowNode): { from: Side; to: Side } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const ba = boxOf(a), bb = boxOf(b);
  const gapX = Math.abs(dx) - (ba.w + bb.w) / 2;
  const gapY = Math.abs(dy) - (ba.h + bb.h) / 2;
  if (dx > 0 && gapX > 12) return { from: "right", to: "left" };   // the normal forward step
  if (gapY > 4 && dy > 0) return { from: "bottom", to: "top" };
  if (gapY > 4 && dy < 0) return { from: "top", to: "bottom" };
  if (dx < 0) return { from: "bottom", to: "bottom" };             // loop back, under both
  return { from: "right", to: "left" };
}

/* ---------- where we are: the top level, or inside some node ---------- */

let currentParent: string | null = null;

const atLevel = (p: string | undefined): boolean => (p ?? null) === currentParent;
/** The nodes on screen right now — everything living at the level we are in. */
const scopeNodes = (): FlowNode[] => G.nodes.filter((n) => atLevel(n.parent));
const scopeEdges = (): FlowEdge[] => G.edges.filter((e) => atLevel(e.parent));
/** Kinds you can step into, like folders. */
const CAN_ENTER: NodeKind[] = ["project", "module", "function"];
const canEnter = (n: FlowNode): boolean => CAN_ENTER.includes(n.kind);
const childrenOf = (id: string): FlowNode[] => G.nodes.filter((n) => n.parent === id);
/** The chain from the top level down to where we are. */
function breadcrumb(): FlowNode[] {
  const path: FlowNode[] = [];
  let id = currentParent;
  const guard = new Set<string>();
  while (id && !guard.has(id)) {
    guard.add(id);
    const n = nodeById(id);
    if (!n) break;
    path.unshift(n);
    id = n.parent ?? null;
  }
  return path;
}

/** Step inside a node, the way you open a folder. */
function enterNode(id: string): void {
  const n = nodeById(id);
  if (!n || !canEnter(n)) return;
  currentParent = id;
  if (n.kind === "function" && !childrenOf(id).length) seedFunctionPorts();
  afterNavigate();
}
function goTo(id: string | null): void {
  currentParent = id;
  afterNavigate();
}
function afterNavigate(): void {
  setPicked([]);
  selectedEdge = null;
  hoverNode = null;
  hoverEdge = null;
  render();
  fitStart();
}
/** A function opens with the two ends its body has to join. */
function seedFunctionPorts(): void {
  const i = addNodeAt(0, 0, { kind: "input", title: "อินพุต", status: "todo", detail: "ฟังก์ชันนี้รับอะไรเข้ามา" });
  const o = addNodeAt(COLW * 2, 0, { kind: "output", title: "เอาต์พุต", status: "todo", detail: "ฟังก์ชันนี้ส่งอะไรออกไป" });
  G.edges.push(newEdge(i.id, o.id));
  scheduleSave();
}
/**
 * Spread the lines that meet a node evenly along whichever side each one
 * already uses. Sides stay as chosen; only the spacing is evened out, in the
 * order of where the other end sits, so the lines don't cross each other.
 */
function evenAnchors(nodeIds: Iterable<string>): number {
  const ids = new Set(nodeIds);
  interface EndRef { e: FlowEdge; end: "from" | "to"; side: Side; along: number }
  const groups = new Map<string, EndRef[]>();

  for (const e of scopeEdges()) {
    const a = nodeById(e.from), b = nodeById(e.to);
    if (!a || !b) continue;
    const auto = sidesFor(a, b);
    const ends: Array<["from" | "to", FlowNode, FlowNode, Side]> = [
      ["from", a, b, e.fromSide ?? auto.from],
      ["to", b, a, e.toSide ?? auto.to],
    ];
    for (const [end, own, other, side] of ends) {
      if (!ids.has(own.id) || !spreadable(own)) continue;
      const key = own.id + "|" + side;
      const ref: EndRef = {
        e, end, side,
        along: side === "left" || side === "right" ? other.y : other.x,
      };
      const list = groups.get(key);
      if (list) list.push(ref); else groups.set(key, [ref]);
    }
  }

  let changed = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((p, q) => p.along - q.along);
    list.forEach((ref, i) => {
      const t = ((i + 1) / (list.length + 1) - 0.5) * 0.72;
      if (ref.end === "from") { ref.e.fromSide = ref.side; ref.e.fromT = t; }
      else { ref.e.toSide = ref.side; ref.e.toT = t; }
      changed++;
    });
  }
  return changed;
}

/** Cut one line, from wherever the person reached for it. */
function cutEdge(id: string): void {
  const e = G.edges.find((q) => q.id === id);
  if (!e) return;
  pushUndo();
  const a = nodeById(e.from), b = nodeById(e.to);
  G.edges = G.edges.filter((q) => q.id !== id);
  if (selectedEdge === id) selectedEdge = null;
  commit("ตัดเส้น " + (a ? a.title : "") + " → " + (b ? b.title : ""));
}

/** A node plus everything nested inside it, at any depth. */
function withDescendants(ids: Iterable<string>): Set<string> {
  const all = new Set(ids);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of G.nodes) {
      if (n.parent && all.has(n.parent) && !all.has(n.id)) { all.add(n.id); grew = true; }
    }
  }
  return all;
}

/** Only straight-sided shapes can carry an anchor away from their mid-point. */
function spreadable(n: FlowNode): boolean {
  const s = kindOf(n).shape;
  return s === "rect" || s === "pill" || s === "doc";
}

/**
 * A point on one side of a node. `tOverride` is a person's dragged position
 * along that side; without one, edges sharing a side fan out evenly.
 */
function anchorOn(n: FlowNode, side: Side, idx = 0, count = 1, tOverride?: number): Point {
  const b = boxOf(n);
  const free = spreadable(n);
  const t = !free ? 0
    : tOverride != null ? clamp(tOverride, -0.45, 0.45)
    : count > 1 ? ((idx + 1) / (count + 1) - 0.5) * 0.72
    : 0;
  switch (side) {
    case "left":   return { x: n.x - b.w / 2, y: n.y + t * b.h };
    case "right":  return { x: n.x + b.w / 2, y: n.y + t * b.h };
    case "top":    return { x: n.x + t * b.w, y: n.y - b.h / 2 };
    case "bottom": return { x: n.x + t * b.w, y: n.y + b.h / 2 };
  }
}
function anchorOut(n: FlowNode): Point { return anchorOn(n, "right"); }

/** Turn a dragged cursor position into the nearest side of `n` and an offset along it. */
function sideAndT(n: FlowNode, p: Point): { side: Side; t: number } {
  const b = boxOf(n);
  const dx = (p.x - n.x) / (b.w / 2);
  const dy = (p.y - n.y) / (b.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { side: dx >= 0 ? "right" : "left", t: clamp(dy / 2, -0.45, 0.45) };
  }
  return { side: dy >= 0 ? "bottom" : "top", t: clamp(dx / 2, -0.45, 0.45) };
}


function nodeById(id: string | null): FlowNode | null {
  return id ? G.nodes.find((n) => n.id === id) ?? null : null;
}
function outEdges(id: string): FlowEdge[] { return G.edges.filter((e) => e.from === id); }
function inEdges(id: string): FlowEdge[] { return G.edges.filter((e) => e.to === id); }

function hueForEdge(e: FlowEdge): EdgeHue {
  if (e.hue && EDGE_HUES.includes(e.hue)) return e.hue;
  const i = G.nodes.findIndex((n) => n.id === e.from);
  const sibs = outEdges(e.from);
  if (sibs.length > 1) {
    const j = sibs.findIndex((s) => s.id === e.id);
    return EDGE_HUES[(Math.max(0, i) + j) % EDGE_HUES.length] as EdgeHue;
  }
  return EDGE_HUES[Math.max(0, i) % EDGE_HUES.length] as EdgeHue;
}

/* ---------- text wrapping (Thai-aware) ---------- */

const mctx = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
let segmenter: Intl.Segmenter | null = null;
try { if (typeof Intl !== "undefined" && Intl.Segmenter) segmenter = new Intl.Segmenter("th", { granularity: "word" }); } catch { /* older browser */ }

function tokens(text: string): string[] {
  if (segmenter) {
    try { return Array.from(segmenter.segment(text), (s) => s.segment); } catch { /* fall through */ }
  }
  return String(text).split(/(\s+)/);
}
function wrap(text: string, font: string, maxW: number, maxLines: number): string[] {
  mctx.font = font;
  const t = String(text || "").trim();
  if (!t) return [""];
  const parts = tokens(t);
  const lines: string[] = [];
  let cur = "";
  for (const p of parts) {
    const next = cur + p;
    if (mctx.measureText(next).width <= maxW || !cur.trim()) { cur = next; continue; }
    lines.push(cur.trim());
    cur = p.replace(/^\s+/, "");
    if (lines.length === maxLines - 1) break;
  }
  if (cur.trim() || lines.length === 0) lines.push(cur.trim());
  if (lines.length > maxLines) lines.length = maxLines;
  if (lines.length === maxLines) {
    const last = lines.length - 1;
    const joined = lines.join("");
    const whole = parts.join("");
    if (joined.replace(/\s/g, "").length < whole.replace(/\s/g, "").length) {
      let s = lines[last] ?? "";
      while (s.length > 1 && mctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
      lines[last] = s + "…";
    }
  }
  return lines;
}

/* ---------- auto layout (layered left → right) ---------- */

function autoLayout(): void {
  const nodes = scopeNodes();
  if (!nodes.length) return;
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const depth = new Map(nodes.map((n) => [n.id, 0]));
  const valid = scopeEdges().filter((e) => index.has(e.from) && index.has(e.to));

  for (let pass = 0; pass < nodes.length + 2; pass++) {
    let changed = false;
    for (const e of valid) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0) && d < nodes.length) { depth.set(e.to, d); changed = true; }
    }
    if (!changed) break;
  }

  const cols = new Map<number, FlowNode[]>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    const list = cols.get(d);
    if (list) list.push(n); else cols.set(d, [n]);
  }
  const keys = [...cols.keys()].sort((a, b) => a - b);

  // order within a column by the average position of its neighbours
  const order = new Map<string, number>();
  for (const k of keys) (cols.get(k) ?? []).forEach((n, i) => order.set(n.id, i));
  for (let pass = 0; pass < 4; pass++) {
    for (const k of keys) {
      const list = cols.get(k) ?? [];
      const score = new Map<string, number>();
      for (const n of list) {
        const prev = inEdges(n.id).map((e) => order.get(e.from)).filter((v): v is number => v != null);
        const next = outEdges(n.id).map((e) => order.get(e.to)).filter((v): v is number => v != null);
        const all = pass % 2 === 0 ? prev : (prev.length ? prev : next);
        score.set(n.id, all.length ? all.reduce((a, b) => a + b, 0) / all.length : order.get(n.id) ?? 0);
      }
      list.sort((a, b) => (score.get(a.id) ?? 0) - (score.get(b.id) ?? 0));
      list.forEach((n, i) => order.set(n.id, i));
    }
  }

  for (const k of keys) {
    const list = cols.get(k) ?? [];
    let y = -((list.length - 1) * ROWH) / 2;
    for (const n of list) {
      if (!n.pinned) { n.x = k * COLW; n.y = y; }
      y += ROWH;
    }
  }
}

/* ---------- edge routing ---------- */

/** Drop repeated points and corners that sit on a straight run. */
function tidy(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
    const flat = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5)
              || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
    if (flat) out.splice(i, 1);
  }
  return out;
}

/** Orthogonal path that leaves side `sa` and arrives at side `sb`, clearing both nodes. */
function routeSides(S: Point, sa: Side, E: Point, sb: Side, stub = 26): Point[] {
  const ds = SIDE_DIR[sa], de = SIDE_DIR[sb];
  const P1 = { x: S.x + ds.x * stub, y: S.y + ds.y * stub };
  const P2 = { x: E.x + de.x * stub, y: E.y + de.y * stub };
  const horizS = ds.y === 0, horizE = de.y === 0;
  const pts: Point[] = [S, P1];

  if (sa === sb) {
    // same side on both ends: run along one shared lane past the further node
    if (horizS) {
      const mx = ds.x > 0 ? Math.max(P1.x, P2.x) : Math.min(P1.x, P2.x);
      pts.push({ x: mx, y: P1.y }, { x: mx, y: P2.y });
    } else {
      const my = ds.y > 0 ? Math.max(P1.y, P2.y) : Math.min(P1.y, P2.y);
      pts.push({ x: P1.x, y: my }, { x: P2.x, y: my });
    }
  } else if (horizS && horizE) {
    if ((P2.x - P1.x) * ds.x > 0) {
      const mx = (P1.x + P2.x) / 2;
      pts.push({ x: mx, y: P1.y }, { x: mx, y: P2.y });
    } else {
      const my = (P1.y + P2.y) / 2;
      pts.push({ x: P1.x, y: my }, { x: P2.x, y: my });
    }
  } else if (!horizS && !horizE) {
    if ((P2.y - P1.y) * ds.y > 0) {
      const my = (P1.y + P2.y) / 2;
      pts.push({ x: P1.x, y: my }, { x: P2.x, y: my });
    } else {
      const mx = (P1.x + P2.x) / 2;
      pts.push({ x: mx, y: P1.y }, { x: mx, y: P2.y });
    }
  } else if (horizS) {
    pts.push({ x: P2.x, y: P1.y });
  } else {
    pts.push({ x: P1.x, y: P2.y });
  }
  pts.push(P2, E);
  return tidy(pts);
}
function roundedPath(pts: Point[], r: number): string {
  const first = pts[0];
  if (!first || pts.length < 2) return "";
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!, a = pts[i - 1]!, b = pts[i + 1]!;
    const d1 = Math.hypot(p.x - a.x, p.y - a.y), d2 = Math.hypot(p.x - b.x, p.y - b.y);
    const rr = Math.max(0, Math.min(r, d1 / 2, d2 / 2));
    if (rr < 0.5) { d += ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`; continue; }
    const s = { x: p.x + (a.x - p.x) / d1 * rr, y: p.y + (a.y - p.y) / d1 * rr };
    const e = { x: p.x + (b.x - p.x) / d2 * rr, y: p.y + (b.y - p.y) / d2 * rr };
    d += ` L ${s.x.toFixed(1)} ${s.y.toFixed(1)} Q ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
  }
  const L = pts[pts.length - 1]!;
  return d + ` L ${L.x.toFixed(1)} ${L.y.toFixed(1)}`;
}
function midOf(pts: Point[]): Point {
  const segs: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const L = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    segs.push(L); total += L;
  }
  let want = total / 2;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!;
    if (want <= seg) {
      const t = seg ? want / seg : 0;
      return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * t, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * t };
    }
    want -= seg;
  }
  return pts[0] ?? { x: 0, y: 0 };
}

/* ---------- render ---------- */

const stage = $<HTMLElement>("stage") as unknown as SVGSVGElement;
let gWorld: SVGGElement, gEdges: SVGGElement, gNodes: SVGGElement;
let gHandles: SVGGElement, gTemp: SVGGElement;

function buildStage(): void {
  stage.textContent = "";
  const defs = el("defs");
  const pat = el("pattern", { id: "grid", width: "28", height: "28", patternUnits: "userSpaceOnUse" });
  pat.appendChild(el("path", { d: "M28 0H0V28", fill: "none", stroke: "var(--grid)", "stroke-width": "1" }));
  defs.appendChild(pat);
  for (const h of EDGE_HUES) {
    const m = el("marker", {
      id: "arw-" + h, viewBox: "0 0 10 10", refX: "8.4", refY: "5",
      markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse", markerUnits: "userSpaceOnUse",
    });
    m.appendChild(el("path", { d: "M0.5 1 L9 5 L0.5 9 z", fill: "var(--" + h + ")" }));
    defs.appendChild(m);
  }
  stage.appendChild(defs);

  gWorld = el("g", { id: "world" });
  gWorld.appendChild(el("rect", { x: "-30000", y: "-30000", width: "60000", height: "60000", fill: "url(#grid)" }));
  gEdges = el("g"); gNodes = el("g"); gHandles = el("g"); gTemp = el("g");
  // handles go ABOVE the nodes: they sit on a node's edge, and under it the
  // node would swallow the press and drag itself instead
  gWorld.append(gEdges, gNodes, gHandles, gTemp);
  stage.appendChild(gWorld);
}

/** Arrow heads live in <defs> in world units — rescale them so they stay readable. */
function sizeMarkers(): void {
  const s = (7 / view.k).toFixed(2);
  for (const h of EDGE_HUES) {
    const m = stage.querySelector("#arw-" + h);
    if (!m) continue;
    m.setAttribute("markerWidth", s);
    m.setAttribute("markerHeight", s);   // refX is in viewBox units, so it stays put
  }
}

/**
 * Edge hover, with a short grace period before it clears. Without it, moving
 * from the line towards its handle crosses a gap and the handle disappears
 * before it can be grabbed.
 */
let hoverEdgeTimer: ReturnType<typeof setTimeout> | null = null;
function setHoverEdge(id: string | null): void {
  if (hoverEdgeTimer) { clearTimeout(hoverEdgeTimer); hoverEdgeTimer = null; }
  if (id === hoverEdge) return;
  if (id === null) {
    hoverEdgeTimer = setTimeout(() => {
      hoverEdgeTimer = null;
      hoverEdge = null;
      renderEdges();
    }, 160);
    return;
  }
  hoverEdge = id;
  renderEdges();
}
const isHandle = (t: EventTarget | null): boolean =>
  t instanceof Element && (t.classList.contains("anchor-h") || t.classList.contains("anchor-grip"));

let handleScale = 1, markerScale = 0;
function applyView(): void {
  gWorld.setAttribute("transform", `translate(${view.x.toFixed(2)} ${view.y.toFixed(2)}) scale(${view.k.toFixed(4)})`);
  $("zLevel").textContent = Math.round(view.k * 100) + "%";
  if (Math.abs(view.k - markerScale) > 0.0005) { markerScale = view.k; sizeMarkers(); }
  // handles and condition chips are drawn at a fixed screen size: redraw on zoom
  if (Math.abs(view.k - handleScale) > 0.0005) renderEdges();
}

function statusColor(s: NodeStatus): string { return "var(--" + (STATUSES[s] ?? STATUSES.todo).hue + ")"; }
/** Border colour of a node: one per kind (--k-* tokens in index.html), so the kind reads at a glance. */
function kindColor(k: NodeKind): string { return "var(--k-" + (k in KINDS ? k : "process") + ")"; }

/**
 * The status as a small mark inside the node, so it reads without relying on
 * colour alone: a check for done, a half-filled dial for in progress, an empty
 * ring for not started, an exclamation for blocked, a spark for an idea.
 */
function statusIcon(status: NodeStatus, cx: number, cy: number, size: number): SVGGElement {
  const s = size / 2;
  const col = statusColor(status);
  const g = el("g", { class: "status-ico" });
  const at = (x: number, y: number): string => `${(cx + x * s).toFixed(1)} ${(cy + y * s).toFixed(1)}`;
  const line = (d: string): SVGPathElement => el("path", {
    d, fill: "none", stroke: col, "stroke-width": "1.7",
    "stroke-linecap": "round", "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke",
  });
  const ring = (r: number): SVGCircleElement => el("circle", {
    cx: cx.toFixed(1), cy: cy.toFixed(1), r: (s * r).toFixed(1),
    fill: "none", stroke: col, "stroke-width": "1.7", "vector-effect": "non-scaling-stroke",
  });

  switch (status) {
    case "done":
      g.appendChild(line(`M ${at(-0.62, 0.05)} L ${at(-0.18, 0.5)} L ${at(0.66, -0.5)}`));
      break;
    case "doing":
      g.appendChild(ring(0.62));
      g.appendChild(el("path", {
        d: `M ${at(0, 0)} L ${at(0, -0.62)} A ${(s * 0.62).toFixed(1)} ${(s * 0.62).toFixed(1)} 0 0 1 ${at(0, 0.62)} Z`,
        fill: col, stroke: "none",
      }));
      break;
    case "todo":
      g.appendChild(ring(0.62));
      break;
    case "blocked":
      g.appendChild(line(`M ${at(0, -0.62)} L ${at(0, 0.12)}`));
      g.appendChild(el("circle", { cx: cx.toFixed(1), cy: (cy + s * 0.52).toFixed(1), r: (s * 0.13).toFixed(1), fill: col }));
      break;
    case "idea":
      g.appendChild(line(
        `M ${at(0, -0.62)} L ${at(0, 0.62)}`
        + ` M ${at(-0.54, -0.31)} L ${at(0.54, 0.31)}`
        + ` M ${at(-0.54, 0.31)} L ${at(0.54, -0.31)}`,
      ));
      break;
  }
  return g;
}

function render(): void {
  if (!gWorld) buildStage();
  renderEdges();
  renderNodes();
  applyView();
  $("emptyState").hidden = !loaded || scopeNodes().length > 0 || currentParent !== null;
  renderList();
  if (!holdInspector) renderInspector();
  renderGoalLine();
  renderCrumbs();
}

/**
 * What to keep bright. Dimming follows the POINTER only — picking a node marks
 * it with a ring instead, so reading or editing one never greys out the map.
 */
function relatedSet(): { id: string; set: Set<string> } | null {
  if (hoverNode && !nodeById(hoverNode)) hoverNode = null;   // never dim for a node that is gone
  const id = hoverNode;
  if (!id) return null;
  const set = new Set<string>([id]);
  for (const e of scopeEdges()) { if (e.from === id) set.add(e.to); if (e.to === id) set.add(e.from); }
  return { id, set };
}

function renderEdges(): void {
  gEdges.textContent = "";
  gHandles.textContent = "";
  handleScale = view.k;
  const rel = relatedSet();

  // Work out every edge's sides first, so edges sharing one side can fan out along it.
  interface Plan { e: FlowEdge; a: FlowNode; b: FlowNode; from: Side; to: Side }
  const key = (id: string, s: Side): string => id + "|" + s;
  const plans: Plan[] = [];
  const counts = new Map<string, number>();
  for (const e of scopeEdges()) {
    const a = nodeById(e.from), b = nodeById(e.to);
    if (!a || !b) continue;
    const auto = sidesFor(a, b);
    const from = e.fromSide ?? auto.from;
    const to = e.toSide ?? auto.to;
    plans.push({ e, a, b, from, to });
    // only ends left on automatic take part in the fan-out
    if (!e.fromSide) counts.set(key(a.id, from), (counts.get(key(a.id, from)) ?? 0) + 1);
    if (!e.toSide) counts.set(key(b.id, to), (counts.get(key(b.id, to)) ?? 0) + 1);
  }
  const used = new Map<string, number>();
  const nextIdx = (id: string, s: Side): number => {
    const k = key(id, s);
    const i = used.get(k) ?? 0;
    used.set(k, i + 1);
    return i;
  };

  for (const { e, a, b, from, to } of plans) {
    const S = e.fromSide
      ? anchorOn(a, from, 0, 1, e.fromT ?? 0)
      : anchorOn(a, from, nextIdx(a.id, from), counts.get(key(a.id, from)) ?? 1);
    const E = e.toSide
      ? anchorOn(b, to, 0, 1, e.toT ?? 0)
      : anchorOn(b, to, nextIdx(b.id, to), counts.get(key(b.id, to)) ?? 1);
    const pts = routeSides(S, from, E, to);
    const d = roundedPath(pts, 13);
    const hue = hueForEdge(e);
    const g = el("g", { class: "edge" });
    const picked = selectedEdge === e.id;
    const hot = !!rel && (e.from === rel.id || e.to === rel.id);
    const dim = (rel && !hot) || (hoverEdge && hoverEdge !== e.id);
    if (picked) g.classList.add("sel");
    if (hot || hoverEdge === e.id || picked) g.classList.add("hot");
    if (dim && hoverEdge !== e.id && !picked) g.classList.add("dim");

    g.appendChild(el("path", { class: "edge-line", d, stroke: "var(--" + hue + ")", "marker-end": "url(#arw-" + hue + ")" }));
    g.appendChild(el("path", { class: "edge-flow", d, stroke: "var(--bg)" }));

    const hit = el("path", { class: "edge-hit", d });
    hit.addEventListener("pointerenter", () => setHoverEdge(e.id));
    hit.addEventListener("pointerleave", (ev: Event) => {
      if (isHandle((ev as PointerEvent).relatedTarget)) return;   // heading for the handle
      if (hoverEdge === e.id) setHoverEdge(null);
    });
    // Pick on press: left to bubble, the press would start the canvas's selection box,
    // which captures the pointer — the click then lands on the canvas and unpicks.
    hit.addEventListener("pointerdown", (ev: PointerEvent) => {
      if (spaceHeld || ev.button !== 0) return;   // hand tool wins
      ev.stopPropagation();
      selectEdge(e.id);
    });
    g.appendChild(hit);

    // A picked line moves above the nodes: where it runs under a box it would
    // otherwise be impossible to see or grab.
    (picked ? gHandles : gEdges).appendChild(g);

    // Draggable attachment points — faint on hover, solid once the line is
    // picked. Sized in screen pixels, and drawn in their own layer above the
    // nodes so a node cannot swallow the press.
    // Which ends to offer. Picking the LINE offers both; picking or pointing at
    // a NODE offers the ends that land on it — the only way to reach a line
    // whose middle runs behind a box.
    const ends: Array<readonly ["from" | "to", Point]> = [];
    if (picked || hoverEdge === e.id) {
      ends.push(["from", S], ["to", E]);
    } else {
      if (pickedNodes.has(e.from) || hoverNode === e.from) ends.push(["from", S]);
      if (pickedNodes.has(e.to) || hoverNode === e.to) ends.push(["to", E]);
    }
    if (ends.length) {
      const r = 7 / view.k, grip = 15 / view.k;
      for (const [end, pt] of ends) {
        const grab = (ev: PointerEvent): void => startAnchorDrag(ev, e.id, end);
        const grip2 = el("circle", { class: "anchor-grip", cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: grip.toFixed(2) });
        grip2.addEventListener("pointerdown", grab);
        const h = el("circle", {
          class: "anchor-h" + (picked ? "" : " ghost"),
          cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: r.toFixed(2),
        });
        h.addEventListener("pointerdown", grab);
        for (const target of [grip2, h]) {
          target.addEventListener("pointerenter", () => setHoverEdge(e.id));
          target.addEventListener("pointerleave", () => { if (!picked) setHoverEdge(null); });
        }
        gHandles.append(grip2, h);
      }
    }

    // A picked line carries its own cut button, above the nodes, so a line
    // hidden behind a box can still be removed where you can see it.
    if (picked) {
      const m = midOf(pts);
      const rr = 9 / view.k, bar = rr * 0.42;
      const cut = el("g", { class: "edge-cut" });
      cut.appendChild(el("circle", { cx: m.x.toFixed(1), cy: m.y.toFixed(1), r: rr.toFixed(2) }));
      cut.appendChild(el("path", {
        d: `M ${(m.x - bar).toFixed(1)} ${(m.y - bar).toFixed(1)} L ${(m.x + bar).toFixed(1)} ${(m.y + bar).toFixed(1)}`
         + ` M ${(m.x + bar).toFixed(1)} ${(m.y - bar).toFixed(1)} L ${(m.x - bar).toFixed(1)} ${(m.y + bar).toFixed(1)}`,
      }));
      const title = el("title");
      title.textContent = "ตัดเส้นนี้";
      cut.appendChild(title);
      // acts on the press itself: a "click" needs the element to survive until
      // release, and the smallest mouse movement redraws it away
      cut.addEventListener("pointerdown", (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
        cutEdge(e.id);
      });
      gHandles.appendChild(cut);
    }

    if (e.label) {
      // drawn around the origin and scaled back by the zoom, so the chip keeps
      // one readable size at every zoom level
      const m = midOf(pts);
      const lg = el("g", {
        class: "edge-label",
        transform: `translate(${m.x.toFixed(1)} ${m.y.toFixed(1)}) scale(${(1 / view.k).toFixed(4)})`,
      });
      mctx.font = '600 10.5px "IBM Plex Sans Thai", sans-serif';
      const w = mctx.measureText(e.label).width + 14;
      lg.appendChild(el("rect", {
        x: (-w / 2).toFixed(1), y: "-9", width: w.toFixed(1), height: "18",
        rx: "4", fill: "var(--bg)", stroke: "var(--" + hue + ")", "stroke-width": "1", opacity: ".96",
      }));
      const t = el("text", { x: "0", y: "3.6", "text-anchor": "middle", fill: "var(--" + hue + ")" });
      t.textContent = e.label;
      lg.appendChild(t);
      g.appendChild(lg);
    }
  }
}

function renderNodes(): void {
  gNodes.textContent = "";
  const rel = relatedSet();
  for (const n of scopeNodes()) {
    const k = kindOf(n);
    const g = el("g", { class: "node", transform: `translate(${n.x} ${n.y})`, "data-id": n.id, tabindex: "0", role: "button" });
    if (pickedNodes.has(n.id)) g.classList.add("sel");
    if (rel && !rel.set.has(n.id)) g.classList.add("dim");

    const sc = statusColor(n.status);   // left bar + status mark
    const kc = kindColor(n.kind);       // border
    const w = k.w, h = k.h;
    const inside = k.shape === "rect" || k.shape === "pill" || k.shape === "doc";

    if (inside) {
      g.appendChild(el("rect", {
        class: "shape", x: -w / 2, y: -h / 2, width: w, height: h,
        rx: k.shape === "pill" ? h / 2 : 10, fill: "var(--bg-3)", stroke: kc,
      }));
      g.appendChild(el("rect", {
        x: -w / 2, y: -h / 2, width: 4, height: h,
        rx: k.shape === "pill" ? 2 : 0, fill: sc, opacity: ".9",
      }));
      if (k.shape === "doc") {
        g.appendChild(el("path", {
          d: `M ${w / 2 - 20} ${-h / 2 + 9} h 11 M ${w / 2 - 20} ${-h / 2 + 14} h 11 M ${w / 2 - 20} ${-h / 2 + 19} h 7`,
          stroke: "var(--fg-3)", "stroke-width": "1.3", fill: "none",
        }));
      }
    } else if (k.shape === "diamond") {
      g.appendChild(el("path", {
        class: "shape", d: `M 0 ${-h / 2} L ${w / 2} 0 L 0 ${h / 2} L ${-w / 2} 0 Z`,
        fill: "var(--bg-3)", stroke: kc,
      }));
    } else {
      g.appendChild(el("circle", { class: "shape", r: w / 2, fill: "var(--bg-3)", stroke: kc }));
      const r2 = w / 2 * 0.62;
      g.appendChild(el("path", {
        d: `M ${-r2} ${-r2} L ${r2} ${r2} M ${r2} ${-r2} L ${-r2} ${r2}`,
        stroke: kc, "stroke-width": "1.6", fill: "none", opacity: ".75",
      }));
    }

    // status mark: inside the box on the left, or at the centre of a diamond
    if (inside) g.appendChild(statusIcon(n.status, -w / 2 + 17, 0, 13));
    else if (k.shape === "diamond") g.appendChild(statusIcon(n.status, 0, 0, 16));

    // label
    const font = '600 12.5px "IBM Plex Sans Thai", sans-serif';
    if (inside) {
      const lines = wrap(n.title, font, w - 52, 2);
      const hasMeta = !!n.owner;
      const top = -((lines.length - 1) * 15) / 2 + (hasMeta && k.shape !== "pill" ? -6 : 0);
      lines.forEach((ln, i) => {
        const t = el("text", { class: "title", x: "10", y: (top + i * 15 + 4.5).toFixed(1), "text-anchor": "middle" });
        t.textContent = ln;
        g.appendChild(t);
      });
      if (hasMeta && k.shape !== "pill") {
        const t = el("text", { class: "sub", x: "10", y: (top + lines.length * 15 + 3).toFixed(1), "text-anchor": "middle" });
        t.textContent = wrap(n.owner, '400 9.5px "JetBrains Mono", monospace', w - 26, 1)[0] ?? "";
        g.appendChild(t);
      }
    } else {
      const lines = wrap(n.title, '600 11.5px "IBM Plex Sans Thai", sans-serif', 150, 2);
      lines.forEach((ln, i) => {
        const t = el("text", { class: "outside", x: "0", y: (h / 2 + 16 + i * 14).toFixed(1), "text-anchor": "middle" });
        t.textContent = ln;
        g.appendChild(t);
      });
    }

    // a folder-ish node says how much is inside it
    if (canEnter(n)) {
      const inside = childrenOf(n.id).length;
      if (inside) {
        const t = el("text", { class: "sub", x: (w / 2 - 9).toFixed(1), y: (h / 2 - 7).toFixed(1), "text-anchor": "end" });
        t.textContent = "⌄ " + inside;
        g.appendChild(t);
      }
    }

    // selection ring
    if (k.shape === "diamond") {
      g.appendChild(el("path", { class: "ring", d: `M 0 ${-h / 2 - 7} L ${w / 2 + 7} 0 L 0 ${h / 2 + 7} L ${-w / 2 - 7} 0 Z` }));
    } else if (k.shape === "gate") {
      g.appendChild(el("circle", { class: "ring", r: w / 2 + 6 }));
    } else {
      g.appendChild(el("rect", {
        class: "ring", x: -w / 2 - 5, y: -h / 2 - 5, width: w + 10, height: h + 10,
        rx: k.shape === "pill" ? (h + 10) / 2 : 14,
      }));
    }

    // someone else has this node picked: their colour, dashed, with their name on it
    const watchers = peers.filter((p) => p.sel === n.id);
    if (watchers.length) {
      const c = peerColor(watchers[0]!.client);
      const pad = 10;
      g.appendChild(k.shape === "diamond"
        ? el("path", { class: "peer-ring", stroke: c, d: `M 0 ${-h / 2 - pad - 3} L ${w / 2 + pad + 3} 0 L 0 ${h / 2 + pad + 3} L ${-w / 2 - pad - 3} 0 Z` })
        : k.shape === "gate"
          ? el("circle", { class: "peer-ring", stroke: c, r: w / 2 + pad })
          : el("rect", {
              class: "peer-ring", stroke: c, x: -w / 2 - pad, y: -h / 2 - pad, width: w + pad * 2, height: h + pad * 2,
              rx: k.shape === "pill" ? (h + pad * 2) / 2 : 16,
            }));
      const label = watchers.map((p) => p.name || "ไม่ระบุชื่อ").join(", ");
      const tw = Math.min(220, label.length * 7 + 14);
      const top = (k.shape === "rect" || k.shape === "doc" ? -h / 2 - pad : -h / 2 - pad - 4) - 18;
      const tag = el("g", { transform: `translate(${-w / 2 - pad} ${top})` });
      tag.appendChild(el("rect", { width: tw, height: 18, rx: 5, fill: c }));
      const tt = el("text", { class: "peer-tag", x: 7, y: 13 });
      tt.textContent = label;
      tag.appendChild(tt);
      g.appendChild(tag);
    }

    // out port
    const port = el("g", { class: "port" });
    port.appendChild(el("circle", { cx: w / 2 + 10, cy: 0, r: 7, fill: "var(--bg-2)", stroke: "var(--accent)", "stroke-width": "1.5" }));
    port.appendChild(el("path", { d: `M ${w / 2 + 6.5} 0 h 7 M ${w / 2 + 10} -3.5 v 7`, stroke: "var(--accent)", "stroke-width": "1.5" }));
    port.addEventListener("pointerdown", (ev: PointerEvent) => startLink(ev, n));
    g.appendChild(port);

    // Hover is worked out from the pointer position in the stage's pointermove
    // handler, not from enter/leave here: re-rendering replaces these elements
    // and a pending "leave" would never fire, leaving the map dimmed for good.
    g.addEventListener("pointerdown", (ev: PointerEvent) => startDrag(ev, n));
    g.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); select(n.id); }
    });
    gNodes.appendChild(g);
  }
}

/** The path from the project down to the level on screen. */
function renderCrumbs(): void {
  const bar = $("crumbs");
  bar.textContent = "";
  const path = breadcrumb();
  bar.hidden = !path.length;
  if (!path.length) return;

  const crumb = (label: string, go: string | null, last: boolean): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "crumb";
    b.textContent = label;
    b.disabled = last;
    if (!last) b.addEventListener("click", () => goTo(go));
    return b;
  };
  bar.appendChild(crumb(boardName || "ทั้งโปรเจค", null, false));
  path.forEach((n, i) => {
    const sep = document.createElement("span");
    sep.className = "sep";
    sep.textContent = "/";
    bar.append(sep, crumb(n.title || "(ไม่มีชื่อ)", n.id, i === path.length - 1));
  });
}

function renderGoalLine(): void {
  const t = G.goal?.title ? G.goal.title : "ผังกระบวนการทำงาน";
  const here = scopeNodes();
  const extra = here.length ? ` · ${here.length} จุด · ${scopeEdges().length} เส้นเชื่อม` : "";
  $("goalLine").textContent = t + extra;
}

/* ---------- node list ---------- */

/** The outline: every node nested under whatever feeds it, as deep as it goes. */
function renderList(): void {
  const ul = $("nodeList");
  ul.textContent = "";
  const here = scopeNodes();
  $("listCount").textContent = here.length ? "(" + here.length + ")" : "";

  const indeg = new Map<string, number>(here.map((n) => [n.id, 0]));
  for (const e of scopeEdges()) if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const roots = here.filter((n) => (indeg.get(n.id) ?? 0) === 0);

  const row = (n: FlowNode, repeat: boolean): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    if (pickedNodes.has(n.id)) b.setAttribute("aria-current", "true");
    const sw = document.createElement("span");
    sw.className = "sw";
    sw.style.background = statusColor(n.status);
    const t = document.createElement("span");
    t.className = "tt";
    t.textContent = (repeat ? "↺ " : "") + (n.title || "(ไม่มีชื่อ)");
    if (repeat) t.title = "วนกลับมาที่จุดเดิม";
    const kd = document.createElement("span");
    kd.className = "kd";
    kd.textContent = KINDS[n.kind].label;
    kd.style.color = kd.style.borderColor = kindColor(n.kind);
    b.append(sw, t, kd);
    b.addEventListener("click", () => { select(n.id); focusNode(n.id); });
    b.addEventListener("pointerenter", () => { hoverNode = n.id; renderEdges(); renderNodes(); });
    return b;
  };

  const seen = new Set<string>();
  const build = (n: FlowNode): HTMLLIElement => {
    const li = document.createElement("li");
    const repeat = seen.has(n.id);
    li.appendChild(row(n, repeat));
    if (!repeat) {
      seen.add(n.id);
      const kids = outEdges(n.id)
        .map((e) => nodeById(e.to))
        .filter((m): m is FlowNode => m !== null);
      if (kids.length) {
        const sub = document.createElement("ul");
        for (const k of kids) sub.appendChild(build(k));
        li.appendChild(sub);
      }
    }
    return li;
  };

  for (const n of (roots.length ? roots : here.slice(0, 1))) ul.appendChild(build(n));
  for (const n of here) if (!seen.has(n.id)) ul.appendChild(build(n));   // stranded in a cycle

  // one leave on the list itself: per-button leaves go stale when it redraws
  ul.addEventListener("pointerleave", () => {
    if (!hoverNode) return;
    hoverNode = null;
    renderEdges();
    renderNodes();
  });
}

/* ---------- inspector ---------- */

function renderInspector(): void {
  // every change of pick passes through here: tell the others what we are looking at
  if (backend && selected !== sentSel) { sentSel = selected; sendPresence(); }
  const box = $("inspectorBody");
  const n = nodeById(selected);
  box.textContent = "";

  if (readOnly) {
    const b = document.createElement("p");
    b.className = "ro-banner";
    b.textContent = "คุณเปิดผังนี้แบบอ่านอย่างเดียว แก้ไขแล้วจะไม่ถูกบันทึก";
    box.appendChild(b);
  }

  if (selectedEdge) { renderEdgeInspector(box); return; }
  if (pickedNodes.size > 1) { renderGroupInspector(box); return; }

  if (!n) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = scopeNodes().length
      ? "คลิกจุดเพื่อดูว่าจุดนั้นทำอะไร หรือคลิกเส้นเพื่อย้ายจุดเชื่อมของเส้นนั้น"
      : "ยังไม่มีจุดในผังนี้";
    box.appendChild(p);
    return;
  }

  const frag = document.createDocumentFragment();

  frag.appendChild(field("ชื่อจุด", input("text", n.title, (v) => patch(n, { title: v }), "เช่น ตรวจเอกสาร")));
  frag.appendChild(field("จุดนี้ทำอะไร", textarea(n.detail, (v) => patch(n, { detail: v }),
    "อธิบายให้คนอ่านเข้าใจว่าจุดนี้รับอะไรเข้ามา ทำอะไร แล้วส่งอะไรออกไป")));

  const two = document.createElement("div");
  two.className = "two";
  const kindOpts = (Object.keys(KINDS) as NodeKind[]).map((k) => [k, KINDS[k].label] as const);
  two.appendChild(field("ชนิดของจุด", selectEl(kindOpts, n.kind, (v) => { if (isKind(v)) patch(n, { kind: v }); })));
  two.appendChild(field("ผู้รับผิดชอบ", input("text", n.owner, (v) => patch(n, { owner: v }), "เช่น ทีม QA")));
  frag.appendChild(two);

  const seg = document.createElement("div");
  seg.className = "seg";
  for (const key of Object.keys(STATUSES) as NodeStatus[]) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-pressed", String(n.status === key));
    if (n.status === key) b.style.color = "var(--" + STATUSES[key].hue + ")";
    const sw = document.createElement("span");
    sw.className = "sw";
    sw.style.background = "var(--" + STATUSES[key].hue + ")";
    b.append(sw, document.createTextNode(STATUSES[key].label));
    b.addEventListener("click", () => patch(n, { status: key }));
    seg.appendChild(b);
  }
  frag.appendChild(field("สถานะ", seg));

  const hr1 = document.createElement("hr");
  hr1.className = "div";
  frag.appendChild(hr1);

  // outgoing
  const h1 = document.createElement("h2");
  h1.className = "sec";
  h1.textContent = "ส่งต่อไปยัง";
  frag.appendChild(h1);
  const outs = outEdges(n.id);
  if (!outs.length) {
    const p = document.createElement("p");
    p.className = "empty-note";
    p.textContent = "จุดนี้เป็นปลายทาง ยังไม่ส่งต่อไปไหน";
    frag.appendChild(p);
  } else {
    const ul = document.createElement("ul");
    ul.className = "links";
    for (const e of outs) {
      const tgt = nodeById(e.to);
      if (!tgt) continue;
      const li = document.createElement("li");
      // the arrow picks the line itself — the only way in when it runs under a box
      const ar = document.createElement("button");
      ar.type = "button";
      ar.className = "arrow";
      ar.textContent = "→";
      ar.title = "เลือกเส้นนี้ เพื่อย้ายจุดเชื่อม";
      ar.style.color = "var(--" + hueForEdge(e) + ")";
      ar.addEventListener("click", () => { selectEdge(e.id); focusEdge(e); });
      const nm = document.createElement("button");
      nm.type = "button";
      nm.className = "nm";
      nm.textContent = tgt.title || "(ไม่มีชื่อ)";
      nm.addEventListener("click", () => { select(tgt.id); focusNode(tgt.id); });
      const lbl = document.createElement("input");
      lbl.className = "lbl";
      lbl.value = e.label || "";
      lbl.placeholder = "เงื่อนไข";
      lbl.addEventListener("change", () => {
        pushUndo();
        e.label = lbl.value.trim();
        commit("แก้เงื่อนไขเส้น " + n.title + " → " + tgt.title);
      });
      const x = document.createElement("button");
      x.type = "button";
      x.className = "x";
      x.textContent = "✕";
      x.title = "ตัดเส้นนี้";
      x.addEventListener("pointerdown", (ev) => { ev.preventDefault(); cutEdge(e.id); });
      li.append(ar, nm, lbl, x);
      ul.appendChild(li);
    }
    frag.appendChild(ul);
  }
  frag.appendChild(addLinkRow(n));

  // incoming
  const h2 = document.createElement("h2");
  h2.className = "sec";
  h2.style.marginTop = "14px";
  h2.textContent = "รับงานมาจาก";
  frag.appendChild(h2);
  const ins = inEdges(n.id);
  if (!ins.length) {
    const p = document.createElement("p");
    p.className = "empty-note";
    p.textContent = "จุดนี้เป็นจุดเริ่ม ไม่มีใครส่งเข้ามา";
    frag.appendChild(p);
  } else {
    const ul = document.createElement("ul");
    ul.className = "links";
    for (const e of ins) {
      const src = nodeById(e.from);
      if (!src) continue;
      const li = document.createElement("li");
      const ar = document.createElement("button");
      ar.type = "button";
      ar.className = "arrow";
      ar.textContent = "←";
      ar.title = "เลือกเส้นนี้ เพื่อย้ายจุดเชื่อม";
      ar.style.color = "var(--" + hueForEdge(e) + ")";
      ar.addEventListener("click", () => { selectEdge(e.id); focusEdge(e); });
      const nm = document.createElement("button");
      nm.type = "button";
      nm.className = "nm";
      nm.textContent = (src.title || "(ไม่มีชื่อ)") + (e.label ? "  ·  " + e.label : "");
      nm.addEventListener("click", () => { select(src.id); focusNode(src.id); });
      const x = document.createElement("button");
      x.type = "button";
      x.className = "x";
      x.textContent = "✕";
      x.title = "ตัดเส้นนี้";
      x.addEventListener("pointerdown", (ev) => { ev.preventDefault(); cutEdge(e.id); });
      li.append(ar, nm, x);
      ul.appendChild(li);
    }
    frag.appendChild(ul);
  }

  const hr2 = document.createElement("hr");
  hr2.className = "div";
  frag.appendChild(hr2);

  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:7px;flex-wrap:wrap";
  if (canEnter(n)) {
    const inside = childrenOf(n.id).length;
    row.appendChild(btn(inside ? "เปิดดูข้างใน (" + inside + ")" : "สร้างโฟลว์ข้างใน", () => enterNode(n.id)));
  }
  row.appendChild(btn(CHILD_LABEL[n.kind] ?? "เพิ่มจุดถัดไป", () => addAfter(n.id)));
  if (outEdges(n.id).length + inEdges(n.id).length > 1) {
    row.appendChild(btn("เกลี่ยจุดเชื่อม", () => {
      pushUndo();
      const c = evenAnchors([n.id]);
      commit(c ? "เกลี่ยจุดเชื่อมของ “" + n.title + "” " + c + " เส้น" : "เกลี่ยจุดเชื่อม");
    }));
  }
  row.appendChild(btn("ทำสำเนาจุด", () => duplicate(n.id)));
  const del = btn("ลบจุดนี้", () => removeNode(n.id));
  del.classList.add("danger");
  row.appendChild(del);
  frag.appendChild(row);

  box.appendChild(frag);
}

/** Panel for a group of picked nodes. */
function renderGroupInspector(box: HTMLElement): void {
  const nodes = G.nodes.filter((n) => pickedNodes.has(n.id));
  const frag = document.createDocumentFragment();

  const h = document.createElement("h2");
  h.className = "sec";
  h.textContent = "เลือกไว้ " + nodes.length + " จุด";
  frag.appendChild(h);

  const names = document.createElement("p");
  names.className = "empty-note";
  names.style.fontStyle = "normal";
  names.textContent = nodes.slice(0, 6).map((n) => n.title || "(ไม่มีชื่อ)").join(" · ")
    + (nodes.length > 6 ? " · และอีก " + (nodes.length - 6) : "");
  frag.appendChild(names);

  const hint = document.createElement("p");
  hint.className = "hint";
  hint.style.margin = "0 0 14px";
  hint.textContent = "ลากจุดไหนก็ได้ในกลุ่ม ทั้งกลุ่มจะย้ายตามไปด้วยกัน";
  frag.appendChild(hint);

  const seg = document.createElement("div");
  seg.className = "seg";
  for (const key of Object.keys(STATUSES) as NodeStatus[]) {
    const b = document.createElement("button");
    b.type = "button";
    const sw = document.createElement("span");
    sw.className = "sw";
    sw.style.background = "var(--" + STATUSES[key].hue + ")";
    b.append(sw, document.createTextNode(STATUSES[key].label));
    b.addEventListener("click", () => {
      pushUndo();
      for (const n of nodes) n.status = key;
      commit("ตั้งสถานะ " + STATUSES[key].label + " ให้ " + nodes.length + " จุด");
    });
    seg.appendChild(b);
  }
  frag.appendChild(field("ตั้งสถานะทั้งกลุ่ม", seg));

  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:7px;flex-wrap:wrap;margin-top:4px";
  row.appendChild(btn("จัดให้ตรงแนวนอน", () => {
    pushUndo();
    const y = nodes.reduce((s, n) => s + n.y, 0) / nodes.length;
    for (const n of nodes) { n.y = Math.round(y / 8) * 8; n.pinned = true; }
    commit("จัดแนวนอน " + nodes.length + " จุด");
  }));
  row.appendChild(btn("จัดให้ตรงแนวตั้ง", () => {
    pushUndo();
    const x = nodes.reduce((s, n) => s + n.x, 0) / nodes.length;
    for (const n of nodes) { n.x = Math.round(x / 8) * 8; n.pinned = true; }
    commit("จัดแนวตั้ง " + nodes.length + " จุด");
  }));
  row.appendChild(btn("เกลี่ยจุดเชื่อม", () => {
    pushUndo();
    const c = evenAnchors(nodes.map((n) => n.id));
    commit(c ? "เกลี่ยจุดเชื่อม " + c + " เส้น" : "เกลี่ยจุดเชื่อม");
  }));
  row.appendChild(btn("ยกเลิกการเลือก", () => { setPicked([]); redrawSelection(); }));
  const del = btn("ลบทั้ง " + nodes.length + " จุด", () => removePicked());
  del.classList.add("danger");
  row.appendChild(del);
  frag.appendChild(row);

  box.appendChild(frag);
}

/** Panel for a selected line: its condition, and where it attaches. */
function renderEdgeInspector(box: HTMLElement): void {
  const e = G.edges.find((x) => x.id === selectedEdge);
  const a = e ? nodeById(e.from) : null;
  const b = e ? nodeById(e.to) : null;
  if (!e || !a || !b) { selectedEdge = null; renderInspector(); return; }

  const frag = document.createDocumentFragment();
  const h = document.createElement("h2");
  h.className = "sec";
  h.textContent = "เส้นเชื่อม";
  frag.appendChild(h);

  const who = document.createElement("p");
  who.style.cssText = "margin:0 0 14px;font-weight:600;font-size:13px";
  who.textContent = (a.title || "(ไม่มีชื่อ)") + "  →  " + (b.title || "(ไม่มีชื่อ)");
  frag.appendChild(who);

  frag.appendChild(field("เงื่อนไขบนเส้น", input("text", e.label, (v) => {
    e.label = v.trim();
    commit("แก้เงื่อนไขเส้น " + a.title + " → " + b.title);
  }, "เช่น ผ่าน / ไม่ผ่าน")));

  // colour: automatic (spread by where the line starts) or one picked by hand
  const hues = document.createElement("div");
  hues.className = "seg";
  const picked = e.hue && EDGE_HUES.includes(e.hue) ? e.hue : null;
  const hueBtn = (label: string, swatch: EdgeHue, on: boolean, apply: () => void, title?: string): void => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    if (on) b.style.color = "var(--" + swatch + ")";
    if (title) b.title = title;
    const sw = document.createElement("span");
    sw.className = "sw";
    sw.style.background = "var(--" + swatch + ")";
    b.append(sw, document.createTextNode(label));
    b.addEventListener("click", () => { if (!on) { pushUndo(); apply(); } });
    hues.appendChild(b);
  };
  const auto = (() => { const t = { ...e }; delete t.hue; return hueForEdge(t); })();
  hueBtn("อัตโนมัติ", auto, !picked, () => {
    delete e.hue;
    commit("ให้สีเส้น " + a.title + " → " + b.title + " เลือกเอง");
  }, "แอปเลือกสีให้ ไล่ตามจุดต้นทาง เส้นที่แยกออกจากจุดเดียวกันจะได้สีต่างกัน");
  for (const h of EDGE_HUES) {
    hueBtn(HUE_LABELS[h], h, picked === h, () => {
      e.hue = h;
      commit("เปลี่ยนสีเส้น " + a.title + " → " + b.title + " เป็น" + HUE_LABELS[h]);
    });
  }
  frag.appendChild(field("สีเส้น", hues));

  const custom = !!(e.fromSide || e.toSide);
  const note = document.createElement("p");
  note.className = "empty-note";
  note.textContent = custom
    ? "จุดเชื่อมตั้งเองไว้แล้ว ลากวงกลมสองวงบนเส้นเพื่อย้ายได้อีก"
    : "ตอนนี้จุดเชื่อมเลือกด้านเอง ลากวงกลมสองวงบนปลายเส้นเพื่อกำหนดตำแหน่งเอง";
  frag.appendChild(note);

  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:7px;flex-wrap:wrap";
  const reset = btn("คืนค่าอัตโนมัติ", () => {
    pushUndo();
    delete e.fromSide; delete e.fromT; delete e.toSide; delete e.toT;
    commit("คืนจุดเชื่อมเป็นอัตโนมัติ");
  });
  reset.disabled = !custom;
  row.appendChild(reset);
  const del = btn("ตัดเส้นนี้", () => cutEdge(e.id));
  del.addEventListener("pointerdown", (ev) => { ev.preventDefault(); cutEdge(e.id); });
  del.classList.add("danger");
  row.appendChild(del);
  frag.appendChild(row);

  box.appendChild(frag);
}

function field(label: string, control: HTMLElement): HTMLDivElement {
  const d = document.createElement("div");
  d.className = "field";
  const l = document.createElement("label");
  l.textContent = label;
  const id = uid("f");
  l.htmlFor = id;
  control.id = id;
  d.append(l, control);
  return d;
}
function input(type: string, value: string, onChange: (v: string) => void, placeholder?: string): HTMLInputElement {
  const i = document.createElement("input");
  i.type = type;
  i.value = value || "";
  if (placeholder) i.placeholder = placeholder;
  let before = i.value;
  i.addEventListener("focus", () => { before = i.value; });
  i.addEventListener("change", () => { if (i.value !== before) { pushUndo(); onChange(i.value); } });
  return i;
}
function textarea(value: string, onChange: (v: string) => void, placeholder?: string): HTMLTextAreaElement {
  const t = document.createElement("textarea");
  t.value = value || "";
  if (placeholder) t.placeholder = placeholder;
  let before = t.value;
  t.addEventListener("focus", () => { before = t.value; });
  t.addEventListener("change", () => { if (t.value !== before) { pushUndo(); onChange(t.value); } });
  return t;
}
function selectEl(opts: ReadonlyArray<readonly [string, string]>, value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = document.createElement("select");
  for (const [v, l] of opts) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = l;
    if (v === value) o.selected = true;
    s.appendChild(o);
  }
  s.addEventListener("change", () => { pushUndo(); onChange(s.value); });
  return s;
}
function btn(label: string, fn: () => void, cls?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn" + (cls ? " " + cls : "");
  b.textContent = label;
  b.addEventListener("click", fn);
  return b;
}
function addLinkRow(n: FlowNode): HTMLDivElement {
  const wrapEl = document.createElement("div");
  wrapEl.className = "addrow";
  const s = document.createElement("select");
  const o0 = document.createElement("option");
  o0.value = "";
  o0.textContent = "+ เชื่อมไปยังจุด…";
  s.appendChild(o0);
  const taken = new Set(outEdges(n.id).map((e) => e.to));
  for (const m of scopeNodes()) {
    if (m.id === n.id || taken.has(m.id)) continue;
    const o = document.createElement("option");
    o.value = m.id;
    o.textContent = m.title || "(ไม่มีชื่อ)";
    s.appendChild(o);
  }
  s.addEventListener("change", () => {
    if (!s.value) return;
    const tgt = nodeById(s.value);
    pushUndo();
    G.edges.push(newEdge(n.id, s.value));
    commit("เชื่อม " + n.title + " → " + (tgt ? tgt.title : ""));
  });
  wrapEl.appendChild(s);
  return wrapEl;
}

/* ---------- mutations ---------- */

const FIELD_LABELS: Record<string, string> = {
  title: "เปลี่ยนชื่อ", detail: "แก้คำอธิบาย", kind: "เปลี่ยนชนิด",
  status: "เปลี่ยนสถานะ", owner: "เปลี่ยนผู้รับผิดชอบ",
};
function patch(n: FlowNode, fields: Partial<FlowNode>): void {
  Object.assign(n, fields);
  const what = Object.keys(fields)[0] ?? "";
  commit((FIELD_LABELS[what] ?? "แก้ไข") + " “" + (n.title || "จุดหนึ่ง") + "”");
}
/** Replace the picked set; `selected` follows it when exactly one node is in. */
function setPicked(ids: Iterable<string>): void {
  pickedNodes = new Set(ids);
  selected = pickedNodes.size === 1 ? pickedNodes.values().next().value ?? null : null;
  selectedEdge = null;
}
function togglePick(id: string): void {
  if (pickedNodes.has(id)) pickedNodes.delete(id);
  else pickedNodes.add(id);
  selected = pickedNodes.size === 1 ? pickedNodes.values().next().value ?? null : null;
  selectedEdge = null;
}
function redrawSelection(): void {
  renderEdges(); renderNodes(); renderList(); renderInspector();
}
function select(id: string | null): void {
  setPicked(id ? [id] : []);
  redrawSelection();
  if (window.innerWidth <= 1180) $("inspector").hidden = false;
}
function selectEdge(id: string | null): void {
  selectedEdge = id;
  selected = null;
  pickedNodes.clear();
  redrawSelection();
  if (id && window.innerWidth <= 1180) $("inspector").hidden = false;
}
/** Centre the view between an edge's two nodes, so both handles are on screen. */
function focusEdge(e: FlowEdge): void {
  const a = nodeById(e.from), b = nodeById(e.to);
  if (!a || !b) return;
  const r = stage.getBoundingClientRect();
  view.x = r.width / 2 - ((a.x + b.x) / 2) * view.k;
  view.y = r.height / 2 - ((a.y + b.y) / 2) * view.k;
  applyView();
}
function focusNode(id: string): void {
  const n = nodeById(id);
  if (!n) return;
  const r = stage.getBoundingClientRect();
  view.x = r.width / 2 - n.x * view.k;
  view.y = r.height / 2 - n.y * view.k;
  applyView();
}
function addNodeAt(x: number, y: number, extra?: Partial<FlowNode>): FlowNode {
  const n: FlowNode = {
    id: uid("n"), title: "จุดใหม่", detail: "", kind: "process", status: "idea",
    owner: "", x, y, pinned: true, ...extra,
  };
  if (currentParent && n.parent === undefined) n.parent = currentParent;
  G.nodes.push(n);
  return n;
}
/** Every edge belongs to the level it was drawn on. */
function newEdge(from: string, to: string, label = ""): FlowEdge {
  const e: FlowEdge = { id: uid("e"), from, to, label };
  if (currentParent) e.parent = currentParent;
  return e;
}
/** Add a node one step to the right of `id`, a level down when `id` is a breakdown node. */
function addAfter(id: string): void {
  const src = nodeById(id);
  if (!src) return;
  pushUndo();
  const kind = CHILD_KIND[src.kind];
  const sibs = outEdges(id).length;
  const n = addNodeAt(src.x + COLW, src.y + sibs * ROWH, kind
    ? { kind, title: kind === "function" ? "ฟังก์ชันใหม่" : "โมดูลใหม่" }
    : undefined);
  G.edges.push(newEdge(id, n.id));
  setPicked([n.id]);
  commit((kind ? "เพิ่ม" + KINDS[kind].label + "ใน “" : "เพิ่มจุดถัดจาก “") + src.title + "”");
}
function duplicate(id: string): void {
  const src = nodeById(id);
  if (!src) return;
  pushUndo();
  const n = addNodeAt(src.x, src.y + ROWH, {
    title: src.title + " (สำเนา)", detail: src.detail, kind: src.kind,
    status: src.status, owner: src.owner,
  });
  selected = n.id;
  commit("ทำสำเนา “" + src.title + "”");
}
function removeNode(id: string): void {
  const n = nodeById(id);
  if (!n) return;
  pushUndo();
  const gone = withDescendants([id]);   // emptying a module takes its contents with it
  G.nodes = G.nodes.filter((m) => !gone.has(m.id));
  G.edges = G.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to) && !(e.parent && gone.has(e.parent)));
  for (const g of gone) pickedNodes.delete(g);
  if (selected && gone.has(selected)) selected = null;
  const inside = gone.size - 1;
  commit("ลบจุด “" + n.title + "”" + (inside ? " พร้อมของข้างใน " + inside + " จุด" : ""));
}
/** Delete every picked node, the lines touching them, and whatever is inside. */
function removePicked(): void {
  if (!pickedNodes.size) return;
  if (pickedNodes.size === 1) { removeNode(pickedNodes.values().next().value as string); return; }
  pushUndo();
  const picked = pickedNodes.size;
  const gone = withDescendants(pickedNodes);
  G.nodes = G.nodes.filter((n) => !gone.has(n.id));
  G.edges = G.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to) && !(e.parent && gone.has(e.parent)));
  setPicked([]);
  commit("ลบ " + picked + " จุด" + (gone.size > picked ? " พร้อมของข้างใน " + (gone.size - picked) + " จุด" : ""));
}

/* ---------- undo ---------- */

function snapshot(): string { return JSON.stringify({ goal: G.goal, nodes: G.nodes, edges: G.edges }); }
function pushUndo(): void {
  undoStack.push(snapshot());
  if (undoStack.length > 40) undoStack.shift();
  redoStack.length = 0;
  syncUndoButtons();
}
function syncUndoButtons(): void {
  $<HTMLButtonElement>("btnUndo").disabled = !undoStack.length;
  $<HTMLButtonElement>("btnRedo").disabled = !redoStack.length;
}
function undo(): void {
  const s = undoStack.pop();
  if (s === undefined) return;
  redoStack.push(snapshot());
  applySnapshot(s);
  commit("เลิกทำ", true);
}
function redo(): void {
  const s = redoStack.pop();
  if (s === undefined) return;
  undoStack.push(snapshot());
  applySnapshot(s);
  commit("ทำซ้ำ", true);
}
function applySnapshot(s: string): void {
  const o = JSON.parse(s) as Graph;
  G.goal = o.goal; G.nodes = o.nodes; G.edges = o.edges;
  if (selected && !nodeById(selected)) selected = null;
  syncUndoButtons();
}

/* ---------- persistence ---------- */

let lastSaved = "";
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving = false, pendingSave = false;

function commit(logText?: string, skipLog?: boolean): void {
  render();
  if (logText && !skipLog) addLog(logText, "me");
  scheduleSave();
}
function scheduleSave(): void {
  dirty = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void doSave(), 420);
}
async function doSave(): Promise<void> {
  if (backend) return saveToServer();
  const str = JSON.stringify({ goal: G.goal, nodes: G.nodes, edges: G.edges });
  if (str === lastSaved) { dirty = false; return; }
  if (saving) { pendingSave = true; return; }
  saving = true;
  try {
    if (db && !readOnly) {
      await db.doc("graph/main").set({ goal: G.goal, nodes: G.nodes, edges: G.edges, by: CLIENT, at: Date.now() });
      setSync("live", "ซิงก์แล้ว");
    } else {
      try { localStorage.setItem("spider-process", str); } catch { /* private window */ }
      setSync("local", db ? "อ่านอย่างเดียว" : "เก็บในเครื่องนี้");
    }
    lastSaved = str;
    dirty = false;
  } catch (e) {
    if (typeof e === "object" && e !== null && (e as { code?: string }).code === "invalid_argument") {
      readOnly = true;
      setSync("local", "อ่านอย่างเดียว");
      renderInspector();
    } else {
      setSync("", "ยังบันทึกไม่สำเร็จ");
    }
  } finally {
    saving = false;
    if (pendingSave) { pendingSave = false; void doSave(); }
  }
}
const EMPTY_GRAPH = JSON.stringify({ goal: { title: "", detail: "" }, nodes: [], edges: [] });

/**
 * Save to the Node server: only what changed since the version we last got,
 * which the server lays over the newest one. Its answer is the merged map, so
 * whatever others saved meanwhile shows up here straight away.
 */
async function saveToServer(): Promise<void> {
  if (!boardId) return;
  if (saving) { pendingSave = true; return; }
  const sent = snapshot();
  const patch: GraphPatch = diffGraph(JSON.parse(lastSaved || EMPTY_GRAPH) as Graph, JSON.parse(sent) as Graph);
  const log = pendingLog;
  if (isEmptyPatch(patch) && !log.length) { dirty = false; return; }
  pendingLog = [];
  saving = true;
  let failed = false;
  try {
    const r = await fetch("api/graph/patch?board=" + encodeURIComponent(boardId), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base: baseRev, client: CLIENT, patch, log } satisfies PatchRequest),
    });
    if (r.status === 404) {
      const why = (await r.json().catch(() => null) as { error?: string } | null)?.error ?? "";
      if (why.includes("ถูกลบ")) {
        // deleted somewhere else: fall back to another project instead of recreating it
        failed = true;
        setTimeout(() => void boardGone(), 0);
        return;
      }
      // a server from before patches (not restarted since an update): save the whole map, as it used to
      await legacyPut();   // `log` is already in `activity`
      lastSaved = sent;
      setSync("live", "บันทึกแล้ว (เซิร์ฟเวอร์รุ่นเก่า — แก้พร้อมกันยังไม่ได้)");
      return;
    }
    if (!r.ok) throw new Error("HTTP " + r.status);
    adoptServer(await r.json() as StoredGraph & { id: string }, sent);
    setSync("live", "บันทึกแล้ว");
  } catch {
    failed = true;
    pendingLog = [...log, ...pendingLog];
    setSync("", "ยังบันทึกไม่สำเร็จ — จะลองใหม่");
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void doSave(), 3000);
  } finally {
    saving = false;
    if (!failed) {
      if (pendingSave || pendingLog.length || snapshot() !== lastSaved) { pendingSave = false; scheduleSave(); }
      else dirty = false;
    }
  }
}
async function legacyPut(): Promise<void> {
  const r = await fetch("api/graph?board=" + encodeURIComponent(boardId ?? ""), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: boardName, goal: G.goal, nodes: G.nodes, edges: G.edges, activity: activity.slice(0, 60) }),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
}
async function boardGone(): Promise<void> {
  setSync("", "โปรเจคนี้ถูกลบไปแล้ว");
  try { localStorage.removeItem(LAST_BOARD); } catch { /* private window */ }
  await openBoard("");
}

/**
 * Take a version from the server. `known` is the map the server already had
 * from us (what we sent, or the last version we got): anything here that
 * differs from it is ours and not saved yet, so it goes back on top.
 */
function adoptServer(j: Partial<StoredGraph> & { id?: string }, known: string): void {
  adoptMeta(j);
  const server = normalizeGraph(j);
  const base = JSON.parse(known || EMPTY_GRAPH) as Graph;
  const remote = diffGraph(base, server);
  lastSaved = JSON.stringify(server);
  if (isEmptyPatch(remote)) return;   // nothing new from anyone else

  const pending = diffGraph(base, JSON.parse(snapshot()) as Graph);
  // undo should take back only your own steps, never someone else's
  const rebase = (s: string): string => JSON.stringify(applyPatch(JSON.parse(s) as Graph, remote));
  undoStack = undoStack.map(rebase);
  redoStack = redoStack.map(rebase);

  reconcileInto(isEmptyPatch(pending) ? server : applyPatch(server, pending));
  if (!isEmptyPatch(pending)) scheduleSave();
  renderRemote();
}
/** Name, revision and activity that come with every version. */
function adoptMeta(j: Partial<StoredGraph> & { id?: string }): void {
  if (typeof j.id === "string") boardId = j.id;   // the server may have chosen for us
  if (typeof j.rev === "number") baseRev = j.rev;
  if (typeof j.name === "string" && j.name !== boardName) {
    boardName = j.name;
    const f = $<HTMLInputElement>("boardName");
    if (document.activeElement !== f) f.value = boardName;
  }
  if (Array.isArray(j.activity)) {
    const next = [...pendingLog, ...j.activity].slice(0, 60);
    if (JSON.stringify(next) !== JSON.stringify(activity)) { activity = next; renderLog(); }
  }
}
/**
 * Move the merged map into G, keeping the very same objects for nodes and
 * edges that still exist — a drag in progress or an open inspector holds on
 * to them, and must keep working.
 */
function reconcileInto(next: Graph): void {
  const keep = <T extends { id: string }>(old: T[], fresh: T[]): T[] => {
    const byId = new Map(old.map((x) => [x.id, x]));
    return fresh.map((f) => {
      const o = byId.get(f.id) as Record<string, unknown> | undefined;
      if (!o) return f;
      for (const k of Object.keys(o)) if (!(k in f)) delete o[k];
      Object.assign(o, f);
      return o as unknown as T;
    });
  };
  G.goal.title = next.goal.title;
  G.goal.detail = next.goal.detail;
  G.nodes = keep(G.nodes, next.nodes);
  G.edges = keep(G.edges, next.edges);
  for (const id of [...pickedNodes]) if (!nodeById(id)) pickedNodes.delete(id);
  selected = pickedNodes.size === 1 ? pickedNodes.values().next().value ?? null : null;
  if (selectedEdge && !G.edges.some((e) => e.id === selectedEdge)) selectedEdge = null;
  if (hoverNode && !nodeById(hoverNode)) hoverNode = null;
  if (currentParent && !nodeById(currentParent)) currentParent = null;
}
/** Redraw after someone else's change, leaving alone any field being typed in. */
function renderRemote(): void {
  const a = document.activeElement;
  holdInspector = a instanceof HTMLElement && $("inspectorBody").contains(a)
    && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT");
  try { render(); } finally { holdInspector = false; }
  const gt = $<HTMLInputElement>("goalTitle"), gd = $<HTMLTextAreaElement>("goalDetail");
  if (document.activeElement !== gt) gt.value = G.goal.title || "";
  if (document.activeElement !== gd) gd.value = G.goal.detail || "";
  syncUndoButtons();
}

function setSync(cls: string, text: string): void {
  $("syncPill").className = "pill" + (cls ? " " + cls : "");
  $("syncTxt").textContent = text;
}

/* ---------- activity log ---------- */

let logTimer: ReturnType<typeof setTimeout> | null = null;
function addLog(text: string, who: ActivityItem["who"]): void {
  const item: ActivityItem = { t: Date.now(), who, uid: myId ?? "", ...(myName ? { name: myName } : {}), text };
  activity.unshift(item);
  if (activity.length > 60) activity.length = 60;
  if (backend) pendingLog.unshift(item);
  renderLog();
  if (logTimer) clearTimeout(logTimer);
  logTimer = setTimeout(() => {
    if (backend) { scheduleSave(); return; }   // the log rides along in the graph file
    if (!db || readOnly) return;
    void db.doc("graph/activity").set({ items: activity.slice(0, 60) }).catch(() => {});
  }, 800);
}
function renderLog(): void {
  const ul = $("logList");
  ul.textContent = "";
  $("logEmpty").hidden = activity.length > 0;
  for (const a of activity.slice(0, 40)) {
    const li = document.createElement("li");
    const w = document.createElement("span");
    w.className = "who " + (a.who === "ai" ? "ai" : "me");
    w.textContent = a.who === "ai" ? "AI" : "คน";
    const t = document.createElement("div");
    t.className = "txt";
    t.appendChild(document.createTextNode(a.text));
    const s = document.createElement("span");
    s.textContent = (a.who === "ai" ? "Claude" : a.uid && a.uid === myId ? myName || "คุณ" : a.name || nameFor(a.uid))
      + " · " + timeAgo(a.t);
    t.appendChild(s);
    li.append(w, t);
    ul.appendChild(li);
  }
}
function nameFor(id: string): string {
  if (!id) return "คนในทีม";
  if (id === myId) return myName || "คุณ";
  return nameCache.get(id) ?? "คนในทีม";
}
function timeAgo(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "เมื่อครู่";
  if (s < 3600) return Math.floor(s / 60) + " นาทีที่แล้ว";
  if (s < 86400) return Math.floor(s / 3600) + " ชั่วโมงที่แล้ว";
  return Math.floor(s / 86400) + " วันที่แล้ว";
}

/* ---------- pan / zoom / drag ---------- */

interface AnchorDragState { id: string; end: "from" | "to"; before: string | null; moved: boolean }
/** One drag can carry several nodes: each keeps its offset and its starting spot. */
interface DragOffset { id: string; dx: number; dy: number; x0: number; y0: number }
interface DragState { offs: DragOffset[]; primary: string; sx: number; sy: number; moved: boolean; before: string | null }
interface MarqueeState { x0: number; y0: number; x1: number; y1: number; add: boolean }
/** `hand` is true when space was held: only then does the drag move the canvas. */
interface PanState { sx: number; sy: number; vx: number; vy: number; moved: boolean; hand: boolean }
interface LinkState { from: string; x: number; y: number; cx: number; cy: number }
interface PinchState { d: number; k: number; mx: number; my: number; vx: number; vy: number }

let drag: DragState | null = null, pan: PanState | null = null, link: LinkState | null = null;
let anchorDrag: AnchorDragState | null = null;
let marquee: MarqueeState | null = null;
/**
 * Double-click is detected here rather than from the browser's `dblclick`:
 * the first click re-renders the node, so the element the browser would
 * anchor that event to is already gone by the time the second click lands.
 */
let lastClick: { id: string; t: number } | null = null;
/** Space held = Photoshop's hand tool: drag moves the canvas instead of a node. */
let spaceHeld = false;
const pointers = new Map<number, Point>();
let pinch: PinchState | null = null;

function toWorld(cx: number, cy: number): Point {
  const r = stage.getBoundingClientRect();
  return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
}

function startDrag(ev: PointerEvent, n: FlowNode): void {
  if (ev.button !== 0 && ev.pointerType === "mouse") return;
  if (spaceHeld) return;   // hand tool wins
  ev.stopPropagation();

  // second press on the same node, soon after the first: open it
  if (lastClick && lastClick.id === n.id && Date.now() - lastClick.t < 450) {
    lastClick = null;
    if (canEnter(n)) { enterNode(n.id); return; }
  }

  // shift adds to or removes from the group; pressing outside it starts a new one
  if (ev.shiftKey) togglePick(n.id);
  else if (!pickedNodes.has(n.id)) setPicked([n.id]);
  redrawSelection();
  if (window.innerWidth <= 1180) $("inspector").hidden = false;

  const p = toWorld(ev.clientX, ev.clientY);
  const ids = pickedNodes.has(n.id) ? [...pickedNodes] : [n.id];
  const offs = ids
    .map((id) => nodeById(id))
    .filter((m): m is FlowNode => m !== null)
    .map((m) => ({ id: m.id, dx: m.x - p.x, dy: m.y - p.y, x0: m.x, y0: m.y }));
  drag = { offs, primary: n.id, sx: p.x, sy: p.y, moved: false, before: null };
  stage.setPointerCapture(ev.pointerId);
}
function startAnchorDrag(ev: PointerEvent, id: string, end: "from" | "to"): void {
  if (spaceHeld) return;   // hand tool wins: let it bubble to the canvas
  ev.stopPropagation();
  ev.preventDefault();
  if (readOnly) return;
  anchorDrag = { id, end, before: null, moved: false };
  stage.setPointerCapture(ev.pointerId);
}
function startLink(ev: PointerEvent, n: FlowNode): void {
  if (spaceHeld) return;   // hand tool wins
  ev.stopPropagation();
  ev.preventDefault();
  if (readOnly) return;
  const a = anchorOut(n);
  link = { from: n.id, x: a.x, y: a.y, cx: a.x, cy: a.y };
  stage.classList.add("linking");
  stage.setPointerCapture(ev.pointerId);
}

stage.addEventListener("pointerdown", (ev: PointerEvent) => {
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    if (a && b) {
      pinch = {
        d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k,
        mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, vx: view.x, vy: view.y,
      };
    }
    drag = null; pan = null;
    return;
  }
  if (drag || link || anchorDrag) return;
  // A plain press is a click, or — once it moves — a selection box.
  // Holding space turns it into the hand tool instead.
  pan = { sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y, moved: false, hand: spaceHeld };
  if (pan.hand) {
    stage.classList.add("panning");
  } else {
    const w = toWorld(ev.clientX, ev.clientY);
    marquee = { x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: ev.shiftKey };
  }
  stage.setPointerCapture(ev.pointerId);
});

stage.addEventListener("pointermove", (ev: PointerEvent) => {
  if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    if (!a || !b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const r = stage.getBoundingClientRect();
    const k = clamp(pinch.k * (d / (pinch.d || 1)), 0.25, 2.4);
    const wx = (pinch.mx - r.left - pinch.vx) / pinch.k;
    const wy = (pinch.my - r.top - pinch.vy) / pinch.k;
    view.k = k;
    view.x = pinch.mx - r.left - wx * k;
    view.y = pinch.my - r.top - wy * k;
    applyView();
    return;
  }
  if (anchorDrag) {
    const e = G.edges.find((x) => x.id === anchorDrag?.id);
    const n = e ? nodeById(anchorDrag.end === "from" ? e.from : e.to) : null;
    if (!e || !n) return;
    if (!anchorDrag.moved) { anchorDrag.before = snapshot(); anchorDrag.moved = true; }
    const { side, t } = sideAndT(n, toWorld(ev.clientX, ev.clientY));
    if (anchorDrag.end === "from") { e.fromSide = side; e.fromT = t; }
    else { e.toSide = side; e.toT = t; }
    renderEdges();
    return;
  }
  if (drag) {
    if (!drag.offs.length) return;
    if (!drag.moved) { drag.before = snapshot(); drag.moved = true; }
    const p = toWorld(ev.clientX, ev.clientY);
    const one = drag.offs.length === 1 ? drag.offs[0] : null;
    if (one) {
      // a single node snaps onto the grid itself
      const m = nodeById(one.id);
      if (m) {
        m.x = Math.round((p.x + one.dx) / 8) * 8;
        m.y = Math.round((p.y + one.dy) / 8) * 8;
        m.pinned = true;
      }
    } else {
      // a group snaps the MOVEMENT, so the spacing inside the group never drifts
      const ddx = Math.round((p.x - drag.sx) / 8) * 8;
      const ddy = Math.round((p.y - drag.sy) / 8) * 8;
      for (const o of drag.offs) {
        const m = nodeById(o.id);
        if (!m) continue;
        m.x = o.x0 + ddx;
        m.y = o.y0 + ddy;
        m.pinned = true;
      }
    }
    renderEdges(); renderNodes();
    return;
  }
  if (link) {
    const p = toWorld(ev.clientX, ev.clientY);
    link.cx = p.x; link.cy = p.y;
    drawTempLink();
    return;
  }
  if (pan) {
    const dx = ev.clientX - pan.sx, dy = ev.clientY - pan.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
    if (pan.hand) {
      view.x = pan.vx + dx;
      view.y = pan.vy + dy;
      applyView();
      return;
    }
    if (marquee) {
      const w = toWorld(ev.clientX, ev.clientY);
      marquee.x1 = w.x;
      marquee.y1 = w.y;
      drawMarquee();
    }
    return;
  }

  // Over a handle: leave hover exactly as it is, or the handle vanishes from
  // under the cursor the moment it crosses into the node it sits on.
  if (isHandle(ev.target)) return;

  // idle: derive hover from where the pointer actually is
  const over = nodeUnder(ev.clientX, ev.clientY);
  const id = over ? over.id : null;
  if (id !== hoverNode) {
    hoverNode = id;
    if (id) setHoverEdge(null);   // grace period still applies
    renderEdges();
    renderNodes();
  }
});

/** Pointer gone from the canvas: nothing is hovered, so nothing stays dimmed. */
stage.addEventListener("pointerleave", () => {
  if (!hoverNode && !hoverEdge) return;
  hoverNode = null;
  hoverEdge = null;
  renderEdges();
  renderNodes();
});

function drawMarquee(): void {
  gTemp.textContent = "";
  if (!marquee) return;
  gTemp.appendChild(el("rect", {
    class: "marquee",
    x: Math.min(marquee.x0, marquee.x1).toFixed(1),
    y: Math.min(marquee.y0, marquee.y1).toFixed(1),
    width: Math.abs(marquee.x1 - marquee.x0).toFixed(1),
    height: Math.abs(marquee.y1 - marquee.y0).toFixed(1),
  }));
}
/** Pick every node the box touches. */
function applyMarquee(m: MarqueeState): void {
  const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1);
  const y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
  const hits = scopeNodes()
    .filter((n) => {
      const b = boxOf(n);
      return n.x + b.w / 2 >= x0 && n.x - b.w / 2 <= x1
          && n.y + b.h / 2 >= y0 && n.y - b.h / 2 <= y1;
    })
    .map((n) => n.id);
  setPicked(m.add ? [...pickedNodes, ...hits] : hits);
  redrawSelection();
}

function endPointer(ev: PointerEvent): void {
  pointers.delete(ev.pointerId);
  if (pointers.size < 2) pinch = null;

  if (anchorDrag) {
    const { moved, before, id } = anchorDrag;
    anchorDrag = null;
    // a press on a handle that did not move picks the line it belongs to,
    // which is how you reach a line running behind a box
    if (!moved) { selectEdge(id); return; }
    if (moved && before !== null) {
      undoStack.push(before);
      if (undoStack.length > 40) undoStack.shift();
      redoStack.length = 0;
      syncUndoButtons();
      scheduleSave();
      renderInspector();
    }
    return;
  }
  if (link) {
    const target = nodeUnder(ev.clientX, ev.clientY);
    stage.classList.remove("linking");
    gTemp.textContent = "";
    const from = link.from;
    link = null;
    if (target && target.id !== from) {
      if (!G.edges.some((e) => e.from === from && e.to === target.id)) {
        pushUndo();
        G.edges.push(newEdge(from, target.id));
        const a = nodeById(from);
        commit("เชื่อม " + (a ? a.title : "") + " → " + target.title);
      }
    } else if (!target) {
      pushUndo();
      const p = toWorld(ev.clientX, ev.clientY);
      const n = addNodeAt(Math.round(p.x / 8) * 8, Math.round(p.y / 8) * 8);
      G.edges.push(newEdge(from, n.id));
      selected = n.id;
      const a = nodeById(from);
      commit("เพิ่มจุดใหม่ต่อจาก “" + (a ? a.title : "") + "”");
    }
    return;
  }
  if (drag) {
    const { moved, before, primary } = drag;
    drag = null;
    // a press that did not move counts as a click, and arms the next one
    lastClick = moved ? null : { id: primary, t: Date.now() };
    if (moved && before !== null) {
      undoStack.push(before);
      if (undoStack.length > 40) undoStack.shift();
      redoStack.length = 0;
      syncUndoButtons();
      scheduleSave();
    }
    return;
  }
  if (pan) {
    const moved = pan.moved;
    pan = null;
    stage.classList.remove("panning");
    if (marquee) {
      const m = marquee;
      marquee = null;
      gTemp.textContent = "";
      if (moved) { applyMarquee(m); return; }
    }
    if (!moved) { setPicked([]); selectedEdge = null; redrawSelection(); }
  }
}
stage.addEventListener("pointerup", endPointer);
stage.addEventListener("pointercancel", endPointer);

function nodeUnder(cx: number, cy: number): FlowNode | null {
  const p = toWorld(cx, cy);
  const list = scopeNodes();
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i]!;
    const b = boxOf(n);
    if (Math.abs(p.x - n.x) <= b.w / 2 + 6 && Math.abs(p.y - n.y) <= b.h / 2 + 6) return n;
  }
  return null;
}
function drawTempLink(): void {
  gTemp.textContent = "";
  if (!link) return;
  const toSide: Side = link.cx >= link.x ? "left" : "right";
  const pts = routeSides({ x: link.x, y: link.y }, "right", { x: link.cx, y: link.cy }, toSide, 20);
  gTemp.appendChild(el("path", {
    d: roundedPath(pts, 13), fill: "none", stroke: "var(--accent)",
    "stroke-width": "2", "stroke-dasharray": "5 5", "marker-end": "url(#arw-cyan)",
  }));
  gTemp.appendChild(el("circle", { cx: link.cx, cy: link.cy, r: 4, fill: "var(--accent)" }));
}

/**
 * ⌘ (or ctrl, which is what a trackpad pinch sends) + scroll zooms at the
 * pointer; a plain scroll moves the canvas, in whichever direction it came.
 */
stage.addEventListener("wheel", (ev: WheelEvent) => {
  ev.preventDefault();
  const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
  const dx = ev.deltaX * unit, dy = ev.deltaY * unit;

  if (ev.metaKey || ev.ctrlKey) {
    const r = stage.getBoundingClientRect();
    // clamped so one mouse notch and one trackpad nudge both feel sane
    const k = clamp(view.k * Math.exp(-clamp(dy, -60, 60) * 0.0025), 0.25, 2.4);
    const wx = (ev.clientX - r.left - view.x) / view.k;
    const wy = (ev.clientY - r.top - view.y) / view.k;
    view.k = k;
    view.x = ev.clientX - r.left - wx * k;
    view.y = ev.clientY - r.top - wy * k;
  } else {
    view.x -= dx;
    view.y -= dy;
  }
  applyView();
}, { passive: false });

stage.addEventListener("dblclick", (ev: MouseEvent) => {
  const hit = nodeUnder(ev.clientX, ev.clientY);
  if (hit) {
    if (canEnter(hit)) enterNode(hit.id);   // open it like a folder
    return;
  }
  pushUndo();
  const p = toWorld(ev.clientX, ev.clientY);
  const n = addNodeAt(Math.round(p.x / 8) * 8, Math.round(p.y / 8) * 8);
  selected = n.id;
  commit("เพิ่มจุดใหม่");
});

interface BBox { x0: number; y0: number; x1: number; y1: number; w: number; h: number }
function bbox(): BBox {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of scopeNodes()) {
    const b = boxOf(n);
    x0 = Math.min(x0, n.x - b.w / 2); x1 = Math.max(x1, n.x + b.w / 2);
    y0 = Math.min(y0, n.y - b.h / 2); y1 = Math.max(y1, n.y + b.h / 2 + 30);
  }
  return { x0, y0, x1, y1, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
function fit(): void {
  if (!scopeNodes().length) { view = { x: stage.clientWidth / 2, y: stage.clientHeight / 2, k: 1 }; applyView(); return; }
  const b = bbox(), pad = 52;
  const r = stage.getBoundingClientRect();
  view.k = clamp(Math.min(r.width / (b.w + pad * 2), r.height / (b.h + pad * 2)), 0.22, 1.3);
  view.x = r.width / 2 - ((b.x0 + b.x1) / 2) * view.k;
  view.y = r.height / 2 - ((b.y0 + b.y1) / 2) * view.k;
  applyView();
}
/** Opening view: readable size, parked at the start of the flow. */
function fitStart(): void {
  if (!scopeNodes().length) { view = { x: stage.clientWidth / 2, y: stage.clientHeight / 2, k: 1 }; applyView(); return; }
  const b = bbox(), pad = 52;
  const r = stage.getBoundingClientRect();
  const k = clamp(Math.min(r.width / (b.w + pad * 2), r.height / (b.h + pad * 2)), 0.62, 1.1);
  view.k = k;
  view.x = (k < 1 ? 52 : r.width / 2 - b.w * k / 2) - b.x0 * k;
  view.y = r.height / 2 - ((b.y0 + b.y1) / 2) * k;
  applyView();
}

/* ---------- AI ---------- */

const OPS_SPEC = `ชนิดจุดมีสองกลุ่ม: กลุ่มโครงสร้าง project / module / function (ใช้ไล่ชั้น โปรเจค → โมดูล → โมดูลย่อย → ฟังก์ชัน ซ้อนลึกเท่าไรก็ได้ โดยเส้นจากพ่อไปลูกคือการบรรจุ) และกลุ่มกระบวนการ start / process / decision / gateway / data / end

รูปแบบ op ที่ใช้ได้ (ops เป็น array เรียงตามลำดับที่ต้องทำ):
{"op":"add_node","id":"ตั้งไอดีใหม่สั้นๆ","title":"ชื่อจุด","detail":"จุดนี้ทำอะไร","kind":"project|module|function|start|process|decision|gateway|data|end","status":"idea|todo|doing|blocked|done","owner":"","after":["ไอดีจุดที่ส่งงานมาที่จุดนี้"],"label":"เงื่อนไขบนเส้น (ถ้ามี)"}
{"op":"update_node","id":"...","title":"...","detail":"...","kind":"...","status":"...","owner":"..."}   // ใส่เฉพาะฟิลด์ที่ต้องการแก้
{"op":"delete_node","id":"..."}
{"op":"connect","from":"...","to":"...","label":"เงื่อนไข"}
{"op":"disconnect","from":"...","to":"..."}
{"op":"set_goal","title":"...","detail":"..."}`;

/** Only the level on screen goes to Claude: smaller prompt, and edits land where you are. */
function graphForAI() {
  const here = scopeNodes();
  const ids = new Set(here.map((n) => n.id));
  const at = currentParent ? nodeById(currentParent) : null;
  return {
    goal: G.goal,
    level: at ? `ข้างใน ${KINDS[at.kind].label} “${at.title}”` : "ชั้นบนสุดของโปรเจค",
    nodes: here.map((n) => ({ id: n.id, title: n.title, detail: n.detail, kind: n.kind, status: n.status, owner: n.owner })),
    edges: scopeEdges().filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ from: e.from, to: e.to, label: e.label || "" })),
  };
}

const ERROR_COPY: Record<string, string> = {
  not_granted: "คุณยังไม่ได้อนุญาตให้หน้านี้เรียก Claude — เปิดสิทธิ์จากเมนูของ artifact แล้วลองใหม่",
  sampling_disabled: "บัญชีนี้ใช้ Claude จากหน้า artifact ไม่ได้",
  rate_limited: "เรียก Claude ถี่เกินไป รอสักครู่แล้วลองใหม่",
  invalid_json: "Claude ตอบกลับมาในรูปแบบที่อ่านไม่ออก ลองสั่งใหม่ให้สั้นลง",
  refused: "Claude ไม่ตอบคำสั่งนี้ ลองเปลี่ยนคำสั่ง",
  prompt_too_large: "ผังใหญ่เกินไปสำหรับคำสั่งเดียว ลองสั่งทีละส่วน",
};

let aiCtl: AbortController | null = null;

async function askAI(text: string): Promise<void> {
  if (!backend && !sampleCap) {
    showAI("ตอนนี้ยังเรียก Claude จากหน้านี้ไม่ได้ (อาจเพราะเปิดนอกแอป Claude หรือยังไม่ได้อนุญาต) — แก้ผังด้วยมือได้ตามปกติ", true);
    return;
  }
  const sel = nodeById(selected);
  const prompt = `คุณคือผู้ช่วยออกแบบผังกระบวนการทำงาน (process flow) ของทีม ตอบเป็นภาษาไทย

ผังปัจจุบัน (JSON):
${JSON.stringify(graphForAI())}

${sel ? `จุดที่ผู้ใช้เลือกอยู่ตอนนี้คือ id="${sel.id}" ชื่อ "${sel.title}"` : "ตอนนี้ผู้ใช้ยังไม่ได้เลือกจุดไหน"}

คำสั่งจากผู้ใช้:
"""${text}"""

ทำตามคำสั่งโดยแก้ผังให้น้อยที่สุดเท่าที่จำเป็น ใช้ id เดิมของจุดที่มีอยู่แล้วเสมอ ถ้าเพิ่มจุดใหม่ให้ตั้ง id ใหม่ที่ไม่ซ้ำ
ทุกจุดที่เพิ่มต้องมี detail บอกว่าจุดนั้นทำอะไร และต้องเชื่อมกับผังเดิมผ่าน after หรือ connect เสมอ
ถ้าคำสั่งเป็นคำถามหรือขอความเห็น ให้ตอบใน message และส่ง ops เป็น array ว่าง

ตอบกลับเป็น JSON อย่างเดียว ไม่ต้องมีข้อความอื่น:
{"message":"สรุปสั้นๆ ว่าทำอะไรไปบ้าง หรือคำตอบของคำถาม","ops":[]}

${OPS_SPEC}`;

  aiCtl = new AbortController();
  const sendBtn = $<HTMLButtonElement>("aiSend");
  sendBtn.disabled = true;
  $("aiStop").hidden = false;
  showAI("กำลังคิด…");

  try {
    let res: Partial<AiResponse> | null;
    if (backend) {
      // the server builds the prompt and shells out to the claude CLI
      const r = await fetch("api/ai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: text, graph: graphForAI(), selected }),
        signal: aiCtl.signal,
      });
      res = await r.json().catch(() => null) as Partial<AiResponse> | null;
      if (!r.ok) {
        const msg = (res as { error?: string } | null)?.error ?? ("HTTP " + r.status);
        throw Object.assign(new Error(msg), { code: "backend" });
      }
    } else {
      res = await sampleCap!.json<Partial<AiResponse>>(prompt, { signal: aiCtl.signal, cache: false, modelTier: "default" });
    }
    const ops: Op[] = Array.isArray(res?.ops) ? res.ops : [];
    const msg = typeof res?.message === "string" ? res.message : "";
    if (ops.length) {
      pushUndo();
      const n = applyOps(ops);
      autoLayoutUnpinned();
      render();
      addLog(msg ? msg.slice(0, 90) : "AI แก้ผัง " + n + " รายการ", "ai");
      scheduleSave();
      showAI((msg || "แก้ผังให้แล้ว") + "\n\n— ปรับไป " + n + " รายการ กด “เลิกทำ” ได้ถ้าไม่ถูกใจ");
    } else {
      showAI(msg || "ยังไม่มีอะไรต้องแก้");
    }
  } catch (e) {
    const err = e as { code?: string; name?: string; message?: string };
    const code = err.code ?? (err.name === "AbortError" ? "cancelled" : "");
    if (code === "cancelled") showAI("หยุดแล้ว");
    else if (code === "backend") showAI(err.message || "เซิร์ฟเวอร์ตอบกลับมาเป็น error", true);
    else showAI(ERROR_COPY[code] ?? "เรียก Claude ไม่สำเร็จ ลองใหม่อีกครั้ง", true);
  } finally {
    aiCtl = null;
    sendBtn.disabled = false;
    $("aiStop").hidden = true;
  }
}

function showAI(text: string, isErr?: boolean): void {
  const o = $("aiOut");
  o.hidden = false;
  o.className = "ai-out" + (isErr ? " err" : "");
  o.textContent = text;
}

/** Apply Claude's ops. Every field is untrusted: clamp, default, and skip what doesn't resolve. */
function applyOps(ops: Op[]): number {
  const idMap = new Map<string, string>();
  const resolve = (id: unknown): string | null => {
    if (id == null) return null;
    const s = String(id);
    return idMap.get(s) ?? (nodeById(s) ? s : null);
  };
  const str = (v: unknown, max: number, fallback = ""): string =>
    (typeof v === "string" && v ? v : fallback).slice(0, max);

  let count = 0;
  for (const raw of ops) {
    if (!raw || typeof raw !== "object") continue;
    try {
      switch (raw.op) {
        case "add_node": {
          const wanted = String(raw.id || uid("n"));
          const id = nodeById(wanted) ? uid("n") : wanted;
          idMap.set(wanted, id);
          G.nodes.push({
            id,
            title: str(raw.title, 80, "จุดใหม่"),
            detail: str(raw.detail, 500),
            kind: isKind(raw.kind) ? raw.kind : "process",
            status: isStatus(raw.status) ? raw.status : "todo",
            owner: str(raw.owner, 60),
            x: 0, y: 0, pinned: false,
            ...(currentParent ? { parent: currentParent } : {}),   // AI edits the level on screen
          });
          count++;
          const after = Array.isArray(raw.after) ? raw.after : (raw.after ? [raw.after] : []);
          for (const a of after) {
            const from = resolve(a);
            if (from && !G.edges.some((e) => e.from === from && e.to === id)) {
              G.edges.push(newEdge(from, id, str(raw.label, 30)));
            }
          }
          break;
        }
        case "update_node": {
          const n = nodeById(resolve(raw.id));
          if (!n) continue;
          if (typeof raw.title === "string") n.title = raw.title.slice(0, 80);
          if (typeof raw.detail === "string") n.detail = raw.detail.slice(0, 500);
          if (isKind(raw.kind)) n.kind = raw.kind;
          if (isStatus(raw.status)) n.status = raw.status;
          if (typeof raw.owner === "string") n.owner = raw.owner.slice(0, 60);
          count++;
          break;
        }
        case "delete_node": {
          const id = resolve(raw.id);
          if (!id) continue;
          G.nodes = G.nodes.filter((n) => n.id !== id);
          G.edges = G.edges.filter((e) => e.from !== id && e.to !== id);
          if (selected === id) selected = null;
          count++;
          break;
        }
        case "connect": {
          const from = resolve(raw.from), to = resolve(raw.to);
          if (!from || !to || from === to) continue;
          if (G.edges.some((e) => e.from === from && e.to === to)) continue;
          G.edges.push(newEdge(from, to, str(raw.label, 30)));
          count++;
          break;
        }
        case "disconnect": {
          const from = resolve(raw.from), to = resolve(raw.to);
          const before = G.edges.length;
          G.edges = G.edges.filter((e) => !(e.from === from && e.to === to));
          if (G.edges.length !== before) count++;
          break;
        }
        case "set_goal": {
          G.goal = {
            title: str(raw.title, 100, G.goal.title),
            detail: str(raw.detail, 300, G.goal.detail),
          };
          $<HTMLInputElement>("goalTitle").value = G.goal.title;
          $<HTMLTextAreaElement>("goalDetail").value = G.goal.detail;
          count++;
          break;
        }
      }
    } catch { /* one bad op must not stop the rest */ }
  }
  return count;
}

function autoLayoutUnpinned(): void {
  if (!G.nodes.some((n) => n.pinned)) { autoLayout(); return; }
  // place only the new, unpinned nodes near their source
  for (const n of G.nodes) {
    if (n.pinned || n.x !== 0 || n.y !== 0) continue;
    const src = inEdges(n.id).map((e) => nodeById(e.from)).find((v): v is FlowNode => v !== null);
    if (src) {
      const sibs = outEdges(src.id).length;
      n.x = src.x + COLW;
      n.y = src.y + (sibs - 1) * (ROWH * 0.7);
    } else {
      n.x = 0;
      n.y = (G.nodes.length % 6) * ROWH;
    }
    n.pinned = true;
  }
}

/* ---------- boot ---------- */

/**
 * Fill whatever a stored map left out. Anything left inside a node that no
 * longer exists would be invisible at every level, so it comes up to the top.
 */
function normalizeGraph(data: GraphInput | null): Graph {
  return tidyGraph({
    goal: { title: data?.goal?.title ?? "", detail: data?.goal?.detail ?? "" },
    nodes: Array.isArray(data?.nodes)
      ? data.nodes.map((n) => ({
          x: 0, y: 0, pinned: false, title: "", detail: "", owner: "",
          status: "todo" as NodeStatus, kind: "process" as NodeKind, ...n,
        }))
      : [],
    // an id made up from the ends, so every browser makes up the same one
    edges: Array.isArray(data?.edges)
      ? data.edges.map((e) => ({ id: "e_" + e.from + "_" + e.to, label: "", ...e }))
      : [],
  });
}

function loadInto(data: GraphInput | null, fromRemote?: boolean): void {
  const g = normalizeGraph(data);
  G.goal = g.goal; G.nodes = g.nodes; G.edges = g.edges;
  // what the store holds, before any layout of our own — so a layout gets saved with the next edit
  lastSaved = JSON.stringify(g);
  if (G.nodes.length && !G.nodes.some((n) => n.pinned)) autoLayout();
  if (selected && !nodeById(selected)) selected = null;
  $<HTMLInputElement>("goalTitle").value = G.goal.title || "";
  $<HTMLTextAreaElement>("goalDetail").value = G.goal.detail || "";
  loaded = true;
  render();
  if (!fromRemote) fitStart();
}

function seedSample(): void {
  pushUndo();
  const s = clone(SAMPLE);
  G.goal = s.goal;
  G.nodes = s.nodes.map((n) => ({ ...n, x: 0, y: 0, pinned: false }));
  G.edges = s.edges;
  autoLayout();
  loaded = true;
  $<HTMLInputElement>("goalTitle").value = G.goal.title;
  $<HTMLTextAreaElement>("goalDetail").value = G.goal.detail;
  render();
  fitStart();
  addLog("ใส่ผังตัวอย่าง", "me");
  scheduleSave();
}
/** Start a breakdown: one project node, ready to grow modules under it. */
function seedProject(): void {
  pushUndo();
  G.goal = {
    title: $<HTMLInputElement>("goalTitle").value || "",
    detail: $<HTMLTextAreaElement>("goalDetail").value || "",
  };
  G.nodes = [];
  G.edges = [];
  const p = addNodeAt(0, 0, {
    title: "โปรเจคใหม่", kind: "project", status: "idea",
    detail: "โปรเจคนี้คืออะไร แล้วแตกเป็นโมดูลอะไรบ้าง",
  });
  setPicked([p.id]);
  loaded = true;
  render();
  fitStart();
  addLog("เริ่มโปรเจคใหม่", "me");
  scheduleSave();
}
function seedBlank(): void {
  pushUndo();
  G.goal = {
    title: $<HTMLInputElement>("goalTitle").value || "",
    detail: $<HTMLTextAreaElement>("goalDetail").value || "",
  };
  G.nodes = [];
  G.edges = [];
  const a = addNodeAt(0, 0, { title: "จุดเริ่มต้น", kind: "start", status: "todo", detail: "อธิบายว่างานเริ่มจากอะไร" });
  selected = a.id;
  loaded = true;
  render();
  fitStart();
  addLog("เริ่มผังใหม่", "me");
  scheduleSave();
}

/* ---------- theme: system → light → dark ---------- */

// The <head> of index.html applies a saved choice before first paint; this
// only drives the button. "system" means no data-theme, so the CSS media
// query decides.
type ThemePref = "system" | "light" | "dark";
const THEME_KEY = "spider-theme";
const THEME_NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
const THEME_LABEL: Record<ThemePref, string> = { system: "ตามระบบ", light: "สว่าง", dark: "มืด" };
const THEME_ICON: Record<ThemePref, string> = {
  system: '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor" stroke="none"/>',
  light: '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/>',
  dark: '<path d="M13.2 9.9A5.6 5.6 0 0 1 6.1 2.8a5.6 5.6 0 1 0 7.1 7.1Z"/>',
};

function themePref(): ThemePref {
  const t = document.documentElement.dataset["theme"];
  return t === "light" || t === "dark" ? t : "system";
}
function applyTheme(pref: ThemePref): void {
  const root = document.documentElement;
  if (pref === "system") delete root.dataset["theme"];
  else root.dataset["theme"] = pref;
  try {
    if (pref === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch { /* private window: the choice just lasts until reload */ }
  const b = $<HTMLButtonElement>("btnTheme");
  const next = THEME_NEXT[pref];
  b.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">${THEME_ICON[pref]}</svg>`;
  b.title = `ธีม: ${THEME_LABEL[pref]} — กดเพื่อเปลี่ยนเป็น${THEME_LABEL[next]}`;
  b.setAttribute("aria-label", b.title);
}
$("btnTheme").addEventListener("click", () => applyTheme(THEME_NEXT[themePref()]));
applyTheme(themePref());

/* ---------- wiring ---------- */

$("btnAdd").addEventListener("click", () => {
  pushUndo();
  const r = stage.getBoundingClientRect();
  const p = toWorld(r.left + r.width / 2, r.top + r.height / 2);
  const n = addNodeAt(Math.round(p.x / 8) * 8, Math.round(p.y / 8) * 8);
  selected = n.id;
  commit("เพิ่มจุดใหม่");
});
// A new project starts below whatever is already on the map, so it never
// lands on top of existing work, and the view jumps to it.
$("btnProject").addEventListener("click", () => {
  pushUndo();
  const b = scopeNodes().length ? bbox() : null;
  const n = addNodeAt(
    b ? Math.round(b.x0 / 8) * 8 : 0,
    b ? Math.round((b.y1 + ROWH * 1.6) / 8) * 8 : 0,
    {
      title: "โปรเจคใหม่", kind: "project", status: "idea",
      detail: "โปรเจคนี้คืออะไร แล้วแตกเป็นโมดูลอะไรบ้าง",
    },
  );
  setPicked([n.id]);
  commit("เพิ่มโปรเจคใหม่");
  focusNode(n.id);
});
$("btnLayout").addEventListener("click", () => {
  pushUndo();
  for (const n of scopeNodes()) n.pinned = false;
  autoLayout();
  commit("จัดผังใหม่");
  fit();
});
$("btnFit").addEventListener("click", fit);
$("btnUndo").addEventListener("click", undo);
$("btnRedo").addEventListener("click", redo);
$("zIn").addEventListener("click", () => { view.k = clamp(view.k * 1.2, 0.25, 2.4); applyView(); });
$("zOut").addEventListener("click", () => { view.k = clamp(view.k / 1.2, 0.25, 2.4); applyView(); });
$("boardPick").addEventListener("change", (e) => {
  void openBoard((e.target as HTMLSelectElement).value);
});
$("btnNewBoard").addEventListener("click", async () => {
  const r = await fetch("api/boards", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "โปรเจคใหม่" }),
  });
  if (!r.ok) return;
  const b = await r.json() as { id: string };
  await openBoard(b.id);
  $("tab-list").click();
  $<HTMLInputElement>("boardName").focus();
  $<HTMLInputElement>("boardName").select();
});
$("boardName").addEventListener("change", async (e) => {
  const name = (e.target as HTMLInputElement).value.trim();
  if (!name || !boardId) return;
  boardName = name;
  await fetch("api/boards/" + encodeURIComponent(boardId), {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  await loadBoards();
});
$("btnDeleteBoard").addEventListener("click", async () => {
  if (!boardId) return;
  const btn = $<HTMLButtonElement>("btnDeleteBoard");
  // two-step: the second click within a few seconds is the confirmation
  if (btn.dataset["armed"] !== "1") {
    btn.dataset["armed"] = "1";
    btn.textContent = "กดอีกครั้งเพื่อลบ “" + boardName + "”";
    setTimeout(() => { btn.dataset["armed"] = "0"; btn.textContent = "ลบโปรเจคนี้"; }, 4000);
    return;
  }
  btn.dataset["armed"] = "0";
  btn.textContent = "ลบโปรเจคนี้";
  const r = await fetch("api/boards/" + encodeURIComponent(boardId), { method: "DELETE" });
  if (!r.ok) return;
  boardId = null;
  try { localStorage.removeItem(LAST_BOARD); } catch { /* private window */ }
  await openBoard("");
});

$("projectBtn").addEventListener("click", seedProject);
$("seedBtn").addEventListener("click", seedSample);
$("blankBtn").addEventListener("click", seedBlank);

$<HTMLInputElement>("goalTitle").addEventListener("change", (e) => {
  pushUndo();
  G.goal.title = (e.target as HTMLInputElement).value;
  commit("ตั้งเป้าหมายของผัง");
});
$<HTMLTextAreaElement>("goalDetail").addEventListener("change", (e) => {
  pushUndo();
  G.goal.detail = (e.target as HTMLTextAreaElement).value;
  commit("แก้คำอธิบายเป้าหมาย");
});

$("aiSend").addEventListener("click", () => {
  const box = $<HTMLTextAreaElement>("aiInput");
  const v = box.value.trim();
  if (!v) { box.focus(); return; }
  void askAI(v);
});
$("aiStop").addEventListener("click", () => { aiCtl?.abort(); });
$("aiInput").addEventListener("keydown", (e) => {
  const ev = e as KeyboardEvent;
  if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") { ev.preventDefault(); $("aiSend").click(); }
});

const CHIPS = [
  "แตกจุดที่เลือกออกเป็นขั้นตอนย่อย 3 ขั้น",
  "เพิ่มจุดตัดสินใจตรวจคุณภาพหลังจุดที่เลือก",
  "ผังนี้มีคอขวดตรงไหน เสนอทางแก้",
  "เติมผู้รับผิดชอบและระยะเวลาให้จุดที่ยังว่าง",
  "ร่างผังใหม่ทั้งหมดจากเป้าหมายที่ตั้งไว้",
];
for (const c of CHIPS) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.textContent = c;
  b.addEventListener("click", () => { $<HTMLTextAreaElement>("aiInput").value = c; void askAI(c); });
  $("aiChips").appendChild(b);
}

const TABS: ReadonlyArray<readonly [string, string]> = [
  ["tab-ai", "pane-ai"], ["tab-list", "pane-list"], ["tab-log", "pane-log"],
];
for (const [tab] of TABS) {
  $(tab).addEventListener("click", () => {
    for (const [t, p] of TABS) {
      const on = t === tab;
      $(t).setAttribute("aria-selected", String(on));
      $(p).hidden = !on;
    }
  });
}
$("btnLeft").addEventListener("click", () => { $("sidebar").hidden = !$("sidebar").hidden; });
$("closeLeft").addEventListener("click", () => { $("sidebar").hidden = true; });
$("closeRight").addEventListener("click", () => { $("inspector").hidden = true; });

function releaseSpace(): void {
  if (!spaceHeld) return;
  spaceHeld = false;
  stage.classList.remove("space");
}
document.addEventListener("keyup", (e: KeyboardEvent) => { if (e.code === "Space") releaseSpace(); });
window.addEventListener("blur", releaseSpace);

document.addEventListener("keydown", (e: KeyboardEvent) => {
  const tag = (e.target as HTMLElement | null)?.tagName ?? "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.code === "Space" && tag !== "BUTTON") {
    e.preventDefault();          // otherwise the page scrolls
    if (!e.repeat && !spaceHeld) { spaceHeld = true; stage.classList.add("space"); }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
    e.preventDefault();
    setPicked(scopeNodes().map((n) => n.id));
    redrawSelection();
  } else if ((e.key === "Delete" || e.key === "Backspace") && selectedEdge) {
    e.preventDefault();
    const edge = G.edges.find((q) => q.id === selectedEdge);
    if (edge) {
      pushUndo();
      const a = nodeById(edge.from), b = nodeById(edge.to);
      G.edges = G.edges.filter((q) => q.id !== edge.id);
      selectedEdge = null;
      commit("ตัดเส้น " + (a ? a.title : "") + " → " + (b ? b.title : ""));
    }
  } else if ((e.key === "Delete" || e.key === "Backspace") && pickedNodes.size) {
    e.preventDefault();
    removePicked();
  } else if (e.key === "Escape") {
    // back to the plain, full-colour overview
    setPicked([]);
    selectedEdge = null;
    hoverNode = null;
    hoverEdge = null;
    render();
  }
});

function applyNarrow(): void {
  const narrow = window.innerWidth <= 1180;
  $("inspector").hidden = narrow && !selected;
  $("sidebar").hidden = window.innerWidth <= 860;
}
window.addEventListener("resize", applyNarrow);

/* first paint */
buildStage();
applyNarrow();
view = { x: 300, y: 260, k: 1 };
render();
setSync("", "กำลังเชื่อมต่อ");
if (document.fonts?.ready) void document.fonts.ready.then(() => { if (loaded) render(); });

/* ---------- backend (the Node server) ---------- */

async function detectBackend(): Promise<HealthResponse | null> {
  if (!/^https?:$/.test(location.protocol)) return null;
  try {
    const r = await fetch("api/health", { cache: "no-store" });
    if (!r.ok) return null;
    const j = await r.json() as HealthResponse;
    return j?.app === "spider-process" ? j : null;
  } catch {
    return null;
  }
}
async function connectBackend(health: HealthResponse): Promise<void> {
  const sendBtn = $<HTMLButtonElement>("aiSend");
  sendBtn.disabled = !health.claude;
  sendBtn.textContent = health.claude ? "ให้ AI แก้ผัง" : "เครื่องนี้ยังไม่มี claude CLI";
  try { boardId = localStorage.getItem(LAST_BOARD); } catch { /* private window */ }
  loadIdentity();
  await pullGraph(true);
  openEvents();
  await loadBoards();
  // the event stream does the work; polling is only the fallback while it is down
  setInterval(() => { if (events?.readyState !== EventSource.OPEN) void pullGraph(false); }, 3000);
  setInterval(() => void pullGraph(false), 30000);
}

/* ---------- several people at once ---------- */

/** Who this browser is to everyone else: a lasting id and a name, both kept in localStorage. */
function loadIdentity(): void {
  try {
    myId = localStorage.getItem(ME_KEY);
    if (!myId) { myId = uid("u"); localStorage.setItem(ME_KEY, myId); }
    myName = localStorage.getItem(NAME_KEY) ?? "";
  } catch { myId = myId ?? uid("u"); }
  if (!myName) {
    myName = "ผู้ใช้ " + (myId ?? "").slice(-3).toUpperCase();
    try { localStorage.setItem(NAME_KEY, myName); } catch { /* private window */ }
  }
}
function renameMe(): void {
  const v = window.prompt("ชื่อที่คนอื่นจะเห็น", myName)?.trim();
  if (!v) return;
  myName = v.slice(0, 40);
  try { localStorage.setItem(NAME_KEY, myName); } catch { /* private window */ }
  renderPeers();
  renderLog();
  sendPresence();
}

/** Live updates for the open board: changes by others, and who is here. */
function openEvents(): void {
  events?.close();
  events = null;
  peers = [];
  renderPeers();
  if (!boardId) return;
  const es = new EventSource("api/events?board=" + encodeURIComponent(boardId) + "&client=" + encodeURIComponent(CLIENT));
  events = es;
  es.addEventListener("open", () => {
    sentSel = selected;
    sendPresence(true);
    void pullGraph(false);   // catch up on anything missed while disconnected
  });
  es.addEventListener("change", (ev) => {
    const d = JSON.parse((ev as MessageEvent<string>).data) as { rev: number; by: string };
    if (d.by !== CLIENT && d.rev > baseRev) void pullGraph(false);
  });
  es.addEventListener("presence", (ev) => {
    peers = (JSON.parse((ev as MessageEvent<string>).data) as Peer[]).filter((p) => p.client !== CLIENT);
    renderPeers();
    renderNodes();
  });
  es.addEventListener("boards", () => void loadBoards());
  es.addEventListener("gone", () => void boardGone());
  es.addEventListener("error", () => { if (es.readyState === EventSource.CONNECTING) setSync("", "กำลังต่อใหม่"); });
}

let presenceTimer: ReturnType<typeof setTimeout> | null = null;
function sendPresence(now = false): void {
  if (!backend || !events) return;
  if (presenceTimer) clearTimeout(presenceTimer);
  presenceTimer = setTimeout(() => {
    void fetch("api/presence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client: CLIENT, name: myName, sel: selected } satisfies Peer),
    }).catch(() => {});
  }, now ? 0 : 150);
}

const PEER_COLORS = ["#e5484d", "#f76b15", "#30a46c", "#0090ff", "#8e4ec6", "#d6409f", "#12a594", "#978365"];
function peerColor(client: string): string {
  let h = 0;
  for (const ch of client) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length]!;
}
/** First letter of a name; a Thai leading vowel (เ แ โ ใ ไ) is skipped so the consonant shows. */
function initial(name: string): string {
  return Array.from(name.trim().replace(/^[เแโใไ]/, ""))[0]?.toUpperCase() ?? "?";
}
function renderPeers(): void {
  const box = $("peers");
  box.textContent = "";
  box.hidden = !backend;
  if (!backend) return;
  const shown = peers.slice(0, 5);
  for (const p of shown) {
    const c = document.createElement("span");
    c.className = "peer";
    c.style.background = peerColor(p.client);
    c.textContent = initial(p.name);
    const n = p.sel ? nodeById(p.sel) : null;
    c.title = (p.name || "ไม่ระบุชื่อ") + (n ? " · กำลังดู “" + (n.title || "จุดหนึ่ง") + "”" : " · เปิดผังนี้อยู่");
    box.appendChild(c);
  }
  if (peers.length > shown.length) {
    const more = document.createElement("span");
    more.className = "peer more";
    more.textContent = "+" + (peers.length - shown.length);
    more.title = peers.slice(shown.length).map((p) => p.name || "ไม่ระบุชื่อ").join(", ");
    box.appendChild(more);
  }
  const me = document.createElement("button");
  me.type = "button";
  me.className = "peer me";
  me.style.background = peerColor(CLIENT);
  me.textContent = initial(myName);
  me.title = "คุณ: " + myName + " — คลิกเพื่อเปลี่ยนชื่อ"
    + (peers.length ? " · กำลังแก้ร่วมกัน " + (peers.length + 1) + " คน" : "");
  me.addEventListener("click", renameMe);
  box.appendChild(me);
}

/* ---------- projects (one file each, like folders) ---------- */

async function loadBoards(): Promise<void> {
  try {
    const r = await fetch("api/boards", { cache: "no-store" });
    if (!r.ok) return;
    renderBoardPick(await r.json() as BoardMeta[]);
  } catch { /* keep whatever the picker shows */ }
}
function renderBoardPick(rows: BoardMeta[]): void {
  const sel = $<HTMLSelectElement>("boardPick");
  sel.textContent = "";
  for (const b of rows) {
    const o = document.createElement("option");
    o.value = b.id;
    o.textContent = b.name + " · " + b.nodes + " จุด";
    if (b.id === boardId) o.selected = true;
    sel.appendChild(o);
  }
  sel.hidden = false;
  $("btnNewBoard").hidden = false;
  $("boardNameField").hidden = false;
  $("boardActions").hidden = rows.length <= 1;   // never offer to delete the last one
}
/** Switch to another project file: drop everything about the old one first. */
async function openBoard(id: string): Promise<void> {
  boardId = id;
  try { localStorage.setItem(LAST_BOARD, id); } catch { /* private window */ }
  undoStack = [];
  redoStack = [];
  syncUndoButtons();
  setPicked([]);
  selectedEdge = null;
  activity = [];
  pendingLog = [];
  lastSaved = "";
  baseRev = 0;
  dirty = false;
  loaded = false;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  await pullGraph(true);
  openEvents();
  await loadBoards();
}

async function pullGraph(first: boolean): Promise<void> {
  if (!first) {
    if (saving || drag || link) return;   // the save's answer brings the newest version anyway
    // unsaved edits here: save now — the answer is the merged map
    if (dirty) { if (saveTimer) clearTimeout(saveTimer); void doSave(); return; }
  }
  let j: (Partial<StoredGraph> & { id?: string }) | null = null;
  try {
    const q = boardId ? "?board=" + encodeURIComponent(boardId) : "";
    const r = await fetch("api/graph" + q, { cache: "no-store" });
    if (r.ok) j = await r.json() as Partial<StoredGraph> & { id?: string };
  } catch {
    setSync("", "ต่อเซิร์ฟเวอร์ไม่ได้");
    if (first) { loaded = true; render(); }
    return;
  }
  if (!saving) setSync("live", "ต่อเซิร์ฟเวอร์แล้ว");
  if (!j) {
    if (first) { loaded = true; render(); }
    return;
  }
  if (first || !loaded) {
    adoptMeta(j);
    loadInto(j, loaded);
    return;
  }
  // an answer that crossed a save in flight, or is no newer than what we have
  if (saving || (typeof j.rev === "number" && j.rev <= baseRev)) return;
  adoptServer(j, lastSaved);
}

/* ---------- capabilities (when served as a claude.ai artifact) ---------- */

function loadLocal(): void {
  let local: string | null = null;
  try { local = localStorage.getItem("spider-process"); } catch { /* private window */ }
  if (local) {
    try { loadInto(JSON.parse(local) as GraphInput); } catch { loaded = true; render(); }
  } else {
    loaded = true;
    render();
  }
  setSync("local", "เก็บในเครื่องนี้");
}

void (async function connect(): Promise<void> {
  backend = await detectBackend();
  if (backend) return connectBackend(backend);

  const timer = setTimeout(() => { if (!loaded) loadLocal(); }, 9000);

  const use = async (n: CapabilityName): Promise<unknown> => {
    try { return await (window.claude?.use(n) ?? Promise.resolve(null)); } catch { return null; }
  };
  const [dbc, uc, sc] = await Promise.all([use("db"), use("user"), use("sample")]);
  db = dbc as ClaudeDb | null;
  userCap = uc as ClaudeUser | null;
  sampleCap = sc as ClaudeSample | null;

  if (!sampleCap) {
    const sendBtn = $<HTMLButtonElement>("aiSend");
    sendBtn.textContent = "เรียก Claude ไม่ได้จากที่นี่";
    sendBtn.disabled = true;
  }

  if (userCap) {
    try { myId = await userCap.id(); } catch { /* no id */ }
    try { myName = (await userCap.me())?.name ?? ""; } catch { /* no name */ }
    try { if ((await userCap.can("data.write")) === false) readOnly = true; } catch { /* unknown */ }
  }

  if (!db) {
    clearTimeout(timer);
    loadLocal();
    return;
  }

  db.doc("graph/main").onSnapshot((snap) => {
    clearTimeout(timer);
    if (!snap.metadata.fromCache) setSync("live", readOnly ? "อ่านอย่างเดียว" : "ซิงก์แล้ว");
    const data = snap.exists ? snap.data() : null;
    if (!data) { if (!loaded) { loaded = true; render(); } return; }
    if (snap.metadata.hasPendingWrites) return;
    if (data["by"] === CLIENT && loaded) return;
    if (drag || link) return;
    const incoming = JSON.stringify({ goal: data["goal"], nodes: data["nodes"], edges: data["edges"] });
    if (incoming === lastSaved) { loaded = true; render(); return; }
    loadInto(data as unknown as GraphInput, loaded);
  }, () => {
    clearTimeout(timer);
    if (!loaded) { loaded = true; render(); }
    setSync("local", "ต่อฐานข้อมูลไม่ได้");
  });

  db.doc("graph/activity").onSnapshot((snap) => {
    const d = snap.exists ? snap.data() : null;
    const items = d?.["items"];
    if (!Array.isArray(items)) return;
    activity = (items as ActivityItem[]).slice(0, 60);
    renderLog();
    const u = userCap;
    if (!u) return;
    const ids = [...new Set(activity.map((a) => a.uid).filter(Boolean))].slice(0, 20);
    if (!ids.length) return;
    void u.profiles(ids).then((ps) => {
      let changed = false;
      for (const id of ids) {
        const nm = ps?.[id]?.name;
        if (nm && nameCache.get(id) !== nm) { nameCache.set(id, nm); changed = true; }
      }
      if (changed) renderLog();
    }).catch(() => {});
  }, () => {});
})();
