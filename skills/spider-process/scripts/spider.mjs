#!/usr/bin/env node
// spider.mjs — read and edit Spider Process flow maps through the app's HTTP API.
//
// Plain JavaScript on purpose: any Node 18+ runs it, with no build step and no
// dependencies, whatever agent or machine picks the skill up.
//
// It applies edits with the same rules the web page uses for Claude's ops
// (src/app/main.ts applyOps): fields are clamped, unknown ids are skipped, and
// new nodes get a position so they don't land stacked on top of each other.
//
//   node spider.mjs help

import { readFile } from "node:fs/promises";

/* ---------------- the app's own rules (keep in step with src/app/main.ts) ---------------- */

const KINDS = ["project", "module", "function", "input", "output",
  "start", "process", "decision", "gateway", "data", "end"];
const STATUSES = ["idea", "todo", "doing", "blocked", "done"];
const COLW = 262, ROWH = 118;            // column / row spacing the page lays out with
const LIMIT = { title: 80, detail: 500, owner: 60, label: 30, goalTitle: 100, goalDetail: 300 };
const ACTIVITY_MAX = 60;

const uid = (p) => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
const clip = (v, max, fallback = "") => (typeof v === "string" && v ? v : fallback).slice(0, max);

/* ---------------- args ---------------- */

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json" || a === "--dry-run") out[a.slice(2)] = true;
    else if (a.startsWith("--")) {
      const [k, inline] = a.slice(2).split("=", 2);
      out[k] = inline ?? argv[++i];
    } else out._.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const BASE = (args.url || process.env.SPIDER_URL || "http://127.0.0.1:4300").replace(/\/+$/, "");

/* ---------------- http ---------------- */

async function api(method, path, body) {
  let r;
  try {
    r = await fetch(BASE + path, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error(`ต่อ ${BASE} ไม่ได้ (${e.cause?.code || e.message}) — เซิร์ฟเวอร์ Spider รันอยู่ไหม? ` +
      `เริ่มด้วย: cd ~/Documents/IHERK/iherk-spider-process && npm start`);
  }
  const text = await r.text();
  let j = null;
  try { j = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!r.ok) throw new Error(`${method} ${path} → HTTP ${r.status}: ${j?.error || text.slice(0, 200)}`);
  return j;
}

const q = (board) => (board ? "?board=" + encodeURIComponent(board) : "");

/** --board takes an id or an exact project name; ids win. */
async function boardArg() {
  const want = args.board;
  if (!want) return undefined;
  const rows = await api("GET", "/api/boards");
  if (rows.some((r) => r.id === want)) return want;
  const named = rows.filter((r) => r.name === want);
  if (named.length === 1) return named[0].id;
  if (named.length > 1) throw new Error(`มีหลายโปรเจคชื่อ "${want}": ${named.map((r) => r.id).join(", ")} — ใช้ id แทน`);
  throw new Error(`ไม่พบโปรเจค "${want}" — ดูรายชื่อด้วย: spider.mjs boards`);
}
const getBoard = (board) => api("GET", "/api/graph" + q(board));

/* ---------------- show ---------------- */

function describe(g) {
  const nodes = g.nodes ?? [], edges = g.edges ?? [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const lines = [];
  lines.push(`board ${g.id}  "${g.name ?? ""}"  — ${nodes.length} nodes, ${edges.length} edges, saved ${g.savedAt ?? "?"}`);
  lines.push(`goal: ${g.goal?.title || "(none)"}${g.goal?.detail ? " — " + g.goal.detail : ""}`);

  // a parent that no longer exists: the page lifts these to the top level on load
  const orphans = nodes.filter((n) => n.parent && !byId.has(n.parent));
  const levelOf = (n) => (n.parent && byId.has(n.parent) ? n.parent : null);

  const printLevel = (parent, path) => {
    const here = nodes.filter((n) => levelOf(n) === parent);
    if (!here.length && parent) return;
    lines.push("");
    lines.push(parent ? `[inside ${path}]` : "[top level]");
    for (const n of here) {
      const inner = nodes.filter((m) => levelOf(m) === n.id).length;
      lines.push(`  ${n.id}  ${(n.kind ?? "process").padEnd(8)} ${(n.status ?? "todo").padEnd(7)} "${n.title ?? ""}"` +
        (n.owner ? `  owner=${n.owner}` : "") + (inner ? `  (${inner} inside)` : ""));
      if (n.detail) lines.push(`      ${n.detail.replace(/\s+/g, " ")}`);
    }
    const ids = new Set(here.map((n) => n.id));
    const es = edges.filter((e) => ids.has(e.from) || ids.has(e.to));
    if (es.length) {
      lines.push("  edges:");
      for (const e of es) lines.push(`    ${e.from} → ${e.to}${e.label ? `  [${e.label}]` : ""}`);
    }
    for (const n of here) {
      if (nodes.some((m) => levelOf(m) === n.id)) printLevel(n.id, (path ? path + " › " : "") + `${n.id} "${n.title}"`);
    }
  };
  printLevel(null, "");

  const dangling = edges.filter((e) => !byId.has(e.from) || !byId.has(e.to));
  if (orphans.length || dangling.length) {
    lines.push("");
    if (orphans.length) lines.push(`note: ${orphans.length} node(s) point at a parent that no longer exists (shown at top level): ${orphans.map((n) => n.id).join(", ")}`);
    if (dangling.length) lines.push(`note: ${dangling.length} edge(s) point at missing nodes: ${dangling.map((e) => e.id).join(", ")}`);
  }
  return lines.join("\n");
}

/* ---------------- apply ---------------- */

function applyOps(g, ops, defaultParent) {
  const report = { applied: [], warnings: [], skipped: [], ids: {} };
  const byId = () => new Map(g.nodes.map((n) => [n.id, n]));
  const idMap = new Map();
  const resolve = (id) => {
    if (id == null || id === "") return null;
    const s = String(id);
    const mapped = idMap.get(s) ?? s;
    return byId().has(mapped) ? mapped : null;
  };
  const skip = (i, op, why) => report.skipped.push(`#${i} ${op?.op ?? "?"}: ${why}`);
  const warn = (i, op, why) => report.warnings.push(`#${i} ${op.op}: ${why}`);
  const parentOf = (raw) => {
    if (raw === null) return null;                     // explicit top level
    if (raw === undefined) return defaultParent;
    return resolve(raw);
  };
  const newEdge = (from, to, label) => {
    const e = { id: uid("e"), from, to, label: clip(label, LIMIT.label) };
    const p = byId().get(to)?.parent;                  // an edge lives on the level of what it joins
    if (p) e.parent = p;
    g.edges.push(e);
  };
  const added = [];

  ops.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") return skip(i, raw, "not an object");
    switch (raw.op) {
      case "add_node": {
        const wanted = String(raw.id || uid("n"));
        const id = byId().has(wanted) ? uid("n") : wanted;
        idMap.set(wanted, id);
        const parent = parentOf(raw.parent);
        if (raw.parent != null && !parent) warn(i, raw, `parent "${raw.parent}" not found — placed at top level`);
        if (raw.kind != null && !KINDS.includes(raw.kind)) warn(i, raw, `kind "${raw.kind}" unknown — used "process"`);
        if (raw.status != null && !STATUSES.includes(raw.status)) warn(i, raw, `status "${raw.status}" unknown — used "todo"`);
        const n = {
          id,
          title: clip(raw.title, LIMIT.title, "จุดใหม่"),
          detail: clip(raw.detail, LIMIT.detail),
          kind: KINDS.includes(raw.kind) ? raw.kind : "process",
          status: STATUSES.includes(raw.status) ? raw.status : "todo",
          owner: clip(raw.owner, LIMIT.owner),
          x: 0, y: 0, pinned: false,
          ...(parent ? { parent } : {}),
        };
        g.nodes.push(n);
        added.push(n);
        if (wanted !== id || !raw.id) report.ids[raw.id ? wanted : "(no id)#" + i] = id;
        report.applied.push(`#${i} add_node ${id} "${n.title}"` + (parent ? ` inside ${parent}` : ""));
        const list = (v) => (Array.isArray(v) ? v : (v ? [v] : []));
        const froms = [];
        for (const a of list(raw.after)) {
          const from = resolve(a);
          if (!from) { warn(i, raw, `after "${a}" not found — no edge`); continue; }
          froms.push(from);
          if (!g.edges.some((e) => e.from === from && e.to === id)) newEdge(from, id, raw.label);
        }
        // "before": this node feeds those. Where an "after" node already led
        // straight to a "before" node, the new node now sits in between, so
        // that direct line goes (its label moves onto the new outgoing edge).
        for (const b of list(raw.before)) {
          const to = resolve(b);
          if (!to) { warn(i, raw, `before "${b}" not found — no edge`); continue; }
          const direct = g.edges.filter((e) => froms.includes(e.from) && e.to === to);
          const keptLabel = direct.find((e) => e.label)?.label ?? "";
          if (direct.length) {
            g.edges = g.edges.filter((e) => !direct.includes(e));
            report.applied.push(`#${i}   removed ${direct.map((e) => e.from + " → " + to).join(", ")} (now goes through ${id})`);
          }
          if (!g.edges.some((e) => e.from === id && e.to === to)) newEdge(id, to, keptLabel);
        }
        return;
      }
      case "update_node": {
        const id = resolve(raw.id);
        const n = id && byId().get(id);
        if (!n) return skip(i, raw, `node "${raw.id}" not found`);
        const changed = [];
        if (typeof raw.title === "string") { n.title = raw.title.slice(0, LIMIT.title); changed.push("title"); }
        if (typeof raw.detail === "string") { n.detail = raw.detail.slice(0, LIMIT.detail); changed.push("detail"); }
        if (typeof raw.owner === "string") { n.owner = raw.owner.slice(0, LIMIT.owner); changed.push("owner"); }
        if (raw.kind != null) {
          if (KINDS.includes(raw.kind)) { n.kind = raw.kind; changed.push("kind"); }
          else warn(i, raw, `kind "${raw.kind}" unknown — left as "${n.kind}"`);
        }
        if (raw.status != null) {
          if (STATUSES.includes(raw.status)) { n.status = raw.status; changed.push("status"); }
          else warn(i, raw, `status "${raw.status}" unknown — left as "${n.status}"`);
        }
        report.applied.push(`#${i} update_node ${id} (${changed.join(", ") || "nothing"})`);
        return;
      }
      case "delete_node": {
        const id = resolve(raw.id);
        if (!id) return skip(i, raw, `node "${raw.id}" not found`);
        // like the page: deleting a module/project takes everything inside it too
        const gone = new Set([id]);
        for (let grew = true; grew;) {
          grew = false;
          for (const n of g.nodes) if (n.parent && gone.has(n.parent) && !gone.has(n.id)) { gone.add(n.id); grew = true; }
        }
        g.nodes = g.nodes.filter((n) => !gone.has(n.id));
        g.edges = g.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to) && !(e.parent && gone.has(e.parent)));
        report.applied.push(`#${i} delete_node ${id}` + (gone.size > 1 ? ` (+${gone.size - 1} inside)` : ""));
        return;
      }
      case "connect": {
        const from = resolve(raw.from), to = resolve(raw.to);
        if (!from || !to) return skip(i, raw, `node "${!from ? raw.from : raw.to}" not found`);
        if (from === to) return skip(i, raw, "from and to are the same node");
        if (g.edges.some((e) => e.from === from && e.to === to)) return skip(i, raw, "edge already exists");
        const m = byId();
        if ((m.get(from).parent ?? null) !== (m.get(to).parent ?? null)) {
          warn(i, raw, "nodes are on different levels — the line only shows inside the level of the target");
        }
        newEdge(from, to, raw.label);
        report.applied.push(`#${i} connect ${from} → ${to}`);
        return;
      }
      case "disconnect": {
        const from = resolve(raw.from), to = resolve(raw.to);
        const before = g.edges.length;
        g.edges = g.edges.filter((e) => !(e.from === from && e.to === to));
        if (g.edges.length === before) return skip(i, raw, "no such edge");
        report.applied.push(`#${i} disconnect ${from} → ${to}`);
        return;
      }
      case "set_goal": {
        g.goal = {
          title: clip(raw.title, LIMIT.goalTitle, g.goal?.title ?? ""),
          detail: clip(raw.detail, LIMIT.goalDetail, g.goal?.detail ?? ""),
        };
        report.applied.push(`#${i} set_goal`);
        return;
      }
      default:
        return skip(i, raw, `unknown op "${raw.op}"`);
    }
  });

  place(g, added.filter((n) => g.nodes.includes(n)));
  return report;
}

/**
 * Give new nodes a spot.
 *
 * The page re-lays-out the top level on every load as long as NO node anywhere
 * is pinned, so on such a map top-level nodes are left at 0,0 for it, and
 * nested ones (a level the page never auto-lays out) get a position but stay
 * unpinned — pinning even one would switch that whole-map layout off.
 *
 * Once something is pinned the map has been arranged by hand: every new node
 * is placed beside what feeds it and pinned, the way the page itself places
 * Claude's additions (autoLayoutUnpinned).
 */
function place(g, added) {
  const anyPinned = g.nodes.some((n) => n.pinned);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const placed = new Set();
  for (const n of added) {
    if (!anyPinned && !n.parent) continue;
    const level = g.nodes.filter((m) => m !== n && (m.parent ?? null) === (n.parent ?? null));
    const settled = level.filter((m) => !added.includes(m) || placed.has(m));
    const src = g.edges.filter((e) => e.to === n.id).map((e) => byId.get(e.from)).find((m) => m && settled.includes(m));
    if (src) {
      const sibs = g.edges.filter((e) => e.from === src.id).length;
      n.x = src.x + COLW;
      n.y = src.y + (sibs - 1) * ROWH * 0.7;
    } else if (settled.length) {
      n.x = Math.max(...settled.map((m) => m.x)) + COLW;
      n.y = Math.min(...settled.map((m) => m.y));
    } else {
      n.x = 0; n.y = 0;
    }
    // step down until it doesn't sit on top of another box
    for (let k = 0; k < 40 && settled.some((m) => Math.abs(m.x - n.x) < 200 && Math.abs(m.y - n.y) < 90); k++) n.y += ROWH;
    n.x = Math.round(n.x); n.y = Math.round(n.y);
    n.pinned = anyPinned;
    placed.add(n);
  }
}

async function readOps(src) {
  const text = !src || src === "-"
    ? await new Promise((res, rej) => { let s = ""; process.stdin.on("data", (d) => (s += d)); process.stdin.on("end", () => res(s)); process.stdin.on("error", rej); })
    : await readFile(src, "utf8");
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error("ops ไม่ใช่ JSON ที่อ่านได้: " + e.message); }
  const ops = Array.isArray(j) ? j : j?.ops;
  if (!Array.isArray(ops)) throw new Error('ops ต้องเป็น array หรือ {"ops":[...]}');
  return { ops, note: Array.isArray(j) ? undefined : j.note };
}

/* ---------------- commands ---------------- */

const HELP = `spider.mjs — Spider Process flow maps from the command line

  node spider.mjs health                         is the server up, is the claude CLI there
  node spider.mjs boards                         list projects (id, name, size)
  node spider.mjs show   [--board ID] [--json]   the whole map, every level, readable
  node spider.mjs apply  [--board ID] [--parent NODE] [--note TEXT] [--dry-run] <ops.json | ->
                                                 apply edit ops (from a file, or stdin with -), then save
  node spider.mjs new-board <name>               create an empty project
  node spider.mjs rename-board --board ID <name>

  --board   project id or exact name from 'boards' (default: the server's first project)
  --parent  level to add nodes on when an add_node has no "parent" (default: top level)
  --url     server (default $SPIDER_URL or http://127.0.0.1:4300)`;

async function main() {
  const [cmd, ...rest] = args._;
  switch (cmd) {
    case "health": {
      const h = await api("GET", "/api/health");
      console.log(JSON.stringify({ url: BASE, ...h }, null, 2));
      return;
    }
    case "boards": {
      const rows = await api("GET", "/api/boards");
      if (args.json) return console.log(JSON.stringify(rows, null, 2));
      for (const b of rows) console.log(`${b.id}  "${b.name}"  ${b.nodes} nodes, ${b.edges} edges, saved ${b.savedAt}`);
      return;
    }
    case "show": {
      const g = await getBoard(await boardArg());
      console.log(args.json ? JSON.stringify(g, null, 2) : describe(g));
      return;
    }
    case "new-board": {
      const name = rest.join(" ").trim();
      if (!name) throw new Error("ต้องใส่ชื่อ: new-board <name>");
      const b = await api("POST", "/api/boards", { name });
      console.log(args.json ? JSON.stringify(b) : `${b.id}  "${b.name}"  (new, empty)`);
      return;
    }
    case "rename-board": {
      const name = rest.join(" ").trim();
      const id = await boardArg();
      if (!id || !name) throw new Error("ใช้: rename-board --board ID <name>");
      console.log(JSON.stringify(await api("PATCH", "/api/boards/" + encodeURIComponent(id), { name })));
      return;
    }
    case "apply": {
      const { ops, note } = await readOps(rest[0]);
      const g = await getBoard(await boardArg());
      const boardId = g.id;
      const startedAt = g.savedAt;
      g.nodes ??= []; g.edges ??= []; g.goal ??= { title: "", detail: "" };

      let defaultParent = null;
      if (args.parent) {
        if (!g.nodes.some((n) => n.id === args.parent)) throw new Error(`--parent "${args.parent}" ไม่มีในผังนี้`);
        defaultParent = args.parent;
      }
      const report = applyOps(g, ops, defaultParent);
      const text = clip(args.note || note, 200, `AI แก้ผัง ${report.applied.length} อย่าง`);

      if (!args["dry-run"] && report.applied.length) {
        // A server that numbers its versions merges our change over whatever others
        // saved since we read (base = the revision we started from). An older one
        // cannot, so there we stop rather than overwrite someone's work.
        if (typeof g.rev !== "number") {
          const now = await getBoard(boardId);
          if (now.savedAt !== startedAt) throw new Error("ผังถูกแก้จากที่อื่นระหว่างทาง ยังไม่ได้บันทึก — รัน apply ใหม่อีกครั้ง");
        }
        const activity = [{ t: Date.now(), who: "ai", uid: "", text }, ...(g.activity ?? [])].slice(0, ACTIVITY_MAX);
        await api("PUT", "/api/graph?board=" + encodeURIComponent(boardId), {
          name: g.name, goal: g.goal, nodes: g.nodes, edges: g.edges, activity,
          ...(typeof g.rev === "number" ? { base: g.rev, client: "agent" } : {}),
        });
      }
      console.log(JSON.stringify({
        board: boardId,
        saved: !args["dry-run"] && report.applied.length > 0,
        applied: report.applied,
        warnings: report.warnings,
        skipped: report.skipped,
        ids: report.ids,
      }, null, 2));
      if (report.skipped.length) process.exitCode = 2;
      return;
    }
    case undefined: case "help": case "--help":
      console.log(HELP);
      return;
    default:
      throw new Error(`ไม่รู้จักคำสั่ง "${cmd}"\n\n${HELP}`);
  }
}

main().catch((e) => { console.error("error: " + e.message); process.exit(1); });
