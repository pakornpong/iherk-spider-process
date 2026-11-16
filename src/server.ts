// Spider Process — static host + a tiny API.
//
// Two things the page cannot do on its own when it runs outside claude.ai:
//   POST /api/ai        asks Claude by shelling out to the `claude` CLI, so no
//                       API key is needed — it uses whatever the CLI is logged in as.
//   GET/PUT /api/graph  keeps the flow map in data/graph.json so every browser
//                       pointed at this server sees the same map.
//
// Runs straight off the TypeScript: Node strips the types, no build step, no
// runtime dependencies.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, extname, resolve as resolvePath } from "node:path";

import { boardsOnDisk, fileStore, postgresStore, type Store } from "./db.ts";
import type {
  AiRequest, AiResponse, ApiError, BoardMeta, ClaudeCliEnvelope, HealthResponse, StoredGraph,
} from "./shared/types.ts";

// .env sits next to package.json; without one everything falls back to defaults
try { process.loadEnvFile(); } catch { /* no .env, that is fine */ }

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");
const DATA = join(ROOT, "data");
const DATABASE_URL = process.env.DATABASE_URL || "";

const PORT = Number(process.env.SPIDER_PORT || 4300);
const HOST = process.env.SPIDER_HOST || "127.0.0.1";
const CLAUDE_BIN = process.env.SPIDER_CLAUDE_BIN || "claude";
const CLAUDE_MODEL = process.env.SPIDER_MODEL || ""; // empty = whatever the CLI defaults to
const AI_TIMEOUT_MS = Number(process.env.SPIDER_AI_TIMEOUT_MS || 240000);

// Claude Code would otherwise try to read and write files while answering.
// This job is pure text in, JSON out.
const NO_TOOLS = "Bash Edit Write Read Glob Grep WebFetch WebSearch Task TodoWrite NotebookEdit";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/* ---------------- helpers ---------------- */

function send(res: ServerResponse, status: number, body: string | Buffer, type = "application/json; charset=utf-8"): void {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, {
    "content-type": type,
    "content-length": buf.length,
    "cache-control": "no-store",
  });
  res.end(buf);
}
const sendJson = (res: ServerResponse, status: number, obj: unknown): void =>
  send(res, status, JSON.stringify(obj));

function readBody(req: IncomingMessage, limitBytes = 2 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Pull one JSON value out of a reply that may be fenced or have a sentence around it. */
function extractJson(text: string): unknown {
  const t = String(text || "").trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { /* not bare JSON */ }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) { try { return JSON.parse(fence[1].trim()); } catch { /* not fenced JSON */ } }
  const start = t.search(/[{[]/);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (start !== -1 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* no embedded JSON */ }
  }
  return null;
}

/* ---------------- claude CLI ---------------- */

let claudeReady: boolean | null = null;
async function checkClaude(): Promise<boolean> {
  if (claudeReady !== null) return claudeReady;
  claudeReady = await new Promise<boolean>((resolve) => {
    const p = spawn(CLAUDE_BIN, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
  return claudeReady;
}

interface ClaudeRun {
  text: string;
  costUsd: number | null;
  durationMs: number | null;
  sessionId: string | null;
}

function runClaude(prompt: string, signal?: AbortSignal): Promise<ClaudeRun> {
  return new Promise<ClaudeRun>((resolve, reject) => {
    const args = ["-p", prompt, "--output-format", "json", "--disallowed-tools", NO_TOOLS];
    if (CLAUDE_MODEL) args.push("--model", CLAUDE_MODEL);

    const child = spawn(CLAUDE_BIN, args, {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });

    let out = "", err = "", done = false;
    const settle = (fn: (v: never) => void, arg: unknown): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      (fn as (v: unknown) => void)(arg);
    };

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      settle(reject as never, new Error(`Claude ไม่ตอบภายใน ${Math.round(AI_TIMEOUT_MS / 1000)} วินาที`));
    }, AI_TIMEOUT_MS);

    if (signal) {
      if (signal.aborted) {
        child.kill("SIGTERM");
        return settle(reject as never, new Error("ยกเลิกแล้ว"));
      }
      signal.addEventListener("abort", () => {
        child.kill("SIGTERM");
        settle(reject as never, new Error("ยกเลิกแล้ว"));
      }, { once: true });
    }

    child.stdout.on("data", (d: Buffer) => { out += d; });
    child.stderr.on("data", (d: Buffer) => { err += d; });
    child.on("error", (e: Error) => settle(reject as never, new Error(`เรียก ${CLAUDE_BIN} ไม่ได้: ${e.message}`)));

    child.on("close", () => {
      // --output-format json prints one object; is_error carries CLI/auth/API
      // failures with the human-readable reason in `result`.
      let env: ClaudeCliEnvelope;
      try {
        env = JSON.parse(out.trim()) as ClaudeCliEnvelope;
      } catch {
        return settle(reject as never, new Error(
          err.trim() || out.trim().slice(0, 300) || "claude ไม่ได้ตอบอะไรกลับมา",
        ));
      }
      if (env.is_error) return settle(reject as never, new Error(env.result || "claude ตอบกลับมาเป็น error"));
      settle(resolve as never, {
        text: String(env.result ?? ""),
        costUsd: env.total_cost_usd ?? null,
        durationMs: env.duration_ms ?? null,
        sessionId: env.session_id ?? null,
      } satisfies ClaudeRun);
    });
  });
}

const OPS_SPEC = `ชนิดจุดมีสองกลุ่ม: กลุ่มโครงสร้าง project / module / function (ใช้ไล่ชั้น โปรเจค → โมดูล → โมดูลย่อย → ฟังก์ชัน ซ้อนลึกเท่าไรก็ได้ โดยเส้นจากพ่อไปลูกคือการบรรจุ) และกลุ่มกระบวนการ start / process / decision / gateway / data / end

รูปแบบ op ที่ใช้ได้ (ops เป็น array เรียงตามลำดับที่ต้องทำ):
{"op":"add_node","id":"ตั้งไอดีใหม่สั้นๆ","title":"ชื่อจุด","detail":"จุดนี้ทำอะไร","kind":"project|module|function|start|process|decision|gateway|data|end","status":"idea|todo|doing|blocked|done","owner":"","after":["ไอดีจุดที่ส่งงานมาที่จุดนี้"],"label":"เงื่อนไขบนเส้น (ถ้ามี)"}
{"op":"update_node","id":"...","title":"...","detail":"...","kind":"...","status":"...","owner":"..."}   // ใส่เฉพาะฟิลด์ที่ต้องการแก้
{"op":"delete_node","id":"..."}
{"op":"connect","from":"...","to":"...","label":"เงื่อนไข"}
{"op":"disconnect","from":"...","to":"..."}
{"op":"set_goal","title":"...","detail":"..."}`;

function buildPrompt({ command, graph, selected }: AiRequest): string {
  const sel = selected && Array.isArray(graph?.nodes)
    ? graph.nodes.find((n) => n && n.id === selected)
    : null;
  return `คุณคือผู้ช่วยออกแบบผังกระบวนการทำงาน (process flow) ของทีม ตอบเป็นภาษาไทย

ผังปัจจุบัน (JSON):
${JSON.stringify(graph)}

${sel ? `จุดที่ผู้ใช้เลือกอยู่ตอนนี้คือ id="${sel.id}" ชื่อ "${sel.title}"` : "ตอนนี้ผู้ใช้ยังไม่ได้เลือกจุดไหน"}

คำสั่งจากผู้ใช้:
"""${command}"""

ทำตามคำสั่งโดยแก้ผังให้น้อยที่สุดเท่าที่จำเป็น ใช้ id เดิมของจุดที่มีอยู่แล้วเสมอ ถ้าเพิ่มจุดใหม่ให้ตั้ง id ใหม่ที่ไม่ซ้ำ
ทุกจุดที่เพิ่มต้องมี detail บอกว่าจุดนั้นทำอะไร และต้องเชื่อมกับผังเดิมผ่าน after หรือ connect เสมอ
ถ้าคำสั่งเป็นคำถามหรือขอความเห็น ให้ตอบใน message และส่ง ops เป็น array ว่าง

ตอบกลับเป็น JSON อย่างเดียว ห้ามมีข้อความอื่นนอก JSON:
{"message":"สรุปสั้นๆ ว่าทำอะไรไปบ้าง หรือคำตอบของคำถาม","ops":[]}

${OPS_SPEC}`;
}

/* ---------------- graph file ---------------- */

const EMPTY: Omit<StoredGraph, "name" | "savedAt"> = {
  goal: { title: "", detail: "" }, nodes: [], edges: [], activity: [],
};
const newId = (): string => "b" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
/** Ids come back from the browser, so never let one reach the filesystem raw. */
const okId = (id: string): boolean => /^[A-Za-z0-9_-]{1,40}$/.test(id);

/** Set at startup: PostgreSQL when DATABASE_URL is given, otherwise JSON files. */
let store: Store;

const readBoard = async (id: string): Promise<StoredGraph | null> =>
  okId(id) ? store.read(id) : null;
const writeBoard = (id: string, b: StoredGraph): Promise<void> => store.write(id, b);
const listBoards = (): Promise<BoardMeta[]> => store.list();

/**
 * A fresh database starts with whatever is already in data/ — the per-project
 * files, or the single map from before projects existed. The files are left
 * alone, so they stay as a backup.
 */
async function seedFromDisk(): Promise<void> {
  if (store.kind !== "postgres") return;
  if ((await listBoards()).length) return;
  const found = await boardsOnDisk(DATA);
  for (const { id, board } of found) await writeBoard(id, board);
  if (found.length) console.log(`  นำเข้า       ${found.length} โปรเจคจาก data/ เข้าฐานข้อมูล (ไฟล์เดิมยังอยู่)`);
}

/** The board a request means: ?board=, else the first one, creating one if there are none. */
async function resolveBoard(url: URL): Promise<string> {
  const asked = url.searchParams.get("board");
  if (asked && okId(asked) && await readBoard(asked)) return asked;
  const rows = await listBoards();
  if (rows[0]) return rows[0].id;
  const id = newId();
  await writeBoard(id, { name: "โปรเจคแรก", ...EMPTY, savedAt: new Date().toISOString() });
  return id;
}

/* ---------------- static ---------------- */

async function serveStatic(res: ServerResponse, pathname: string): Promise<void> {
  const rel = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) return send(res, 403, "forbidden", "text/plain; charset=utf-8");
  if (rel === "/" || rel === "\\" || rel.endsWith("/")) file = join(file, "index.html");

  try {
    const buf = await readFile(file);
    const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
    return send(res, 200, buf, type);
  } catch {
    return send(res, 404, "ไม่พบไฟล์นี้", "text/plain; charset=utf-8");
  }
}

/* ---------------- routes ---------------- */

async function handleGraphPut(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const body = JSON.parse(await readBody(req)) as Partial<StoredGraph>;
  if (!body || !Array.isArray(body.nodes) || !Array.isArray(body.edges)) {
    return sendJson(res, 400, { error: "ต้องมี nodes และ edges เป็น array" } satisfies ApiError);
  }
  // A page that still has a deleted project open must not write it back.
  const asked = url.searchParams.get("board");
  if (asked && !(await readBoard(asked))) {
    return sendJson(res, 404, { error: "โปรเจคนี้ถูกลบไปแล้ว" } satisfies ApiError);
  }
  const id = await resolveBoard(url);
  const current = await readBoard(id);
  await writeBoard(id, {
    name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : current?.name || "ไม่มีชื่อ",
    goal: body.goal ?? { title: "", detail: "" },
    nodes: body.nodes,
    edges: body.edges,
    activity: Array.isArray(body.activity) ? body.activity.slice(0, 60) : [],
    savedAt: new Date().toISOString(),
  });
  return sendJson(res, 200, { ok: true, board: id });
}

async function handleBoards(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const parts = url.pathname.split("/").filter(Boolean);   // api, boards, [id]
  const id = parts[2];

  if (req.method === "GET" && !id) return sendJson(res, 200, await listBoards());

  if (req.method === "POST" && !id) {
    const body = JSON.parse((await readBody(req)) || "{}") as { name?: string };
    const name = (body.name || "").trim() || "โปรเจคใหม่";
    const fresh = newId();
    await writeBoard(fresh, { name, ...EMPTY, savedAt: new Date().toISOString() });
    return sendJson(res, 200, { id: fresh, name });
  }

  if (!id || !okId(id)) return sendJson(res, 404, { error: "ไม่พบโปรเจคนี้" } satisfies ApiError);
  const board = await readBoard(id);
  if (!board) return sendJson(res, 404, { error: "ไม่พบโปรเจคนี้" } satisfies ApiError);

  if (req.method === "PATCH") {
    const body = JSON.parse((await readBody(req)) || "{}") as { name?: string };
    const name = (body.name || "").trim();
    if (!name) return sendJson(res, 400, { error: "ต้องมีชื่อ" } satisfies ApiError);
    await writeBoard(id, { ...board, name, savedAt: new Date().toISOString() });
    return sendJson(res, 200, { ok: true, name });
  }

  if (req.method === "DELETE") {
    if ((await listBoards()).length <= 1) {
      return sendJson(res, 400, { error: "เหลือโปรเจคเดียว ลบไม่ได้" } satisfies ApiError);
    }
    await store.remove(id);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 405, { error: "method ไม่รองรับ" } satisfies ApiError);
}

async function handleAi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!(await checkClaude())) {
    return sendJson(res, 503, {
      error: `เครื่องนี้เรียก "${CLAUDE_BIN}" ไม่ได้ ติดตั้ง Claude Code ก่อน`,
    } satisfies ApiError);
  }
  const body = JSON.parse(await readBody(req)) as Partial<AiRequest>;
  const command = String(body.command || "").trim();
  if (!command) return sendJson(res, 400, { error: "ยังไม่ได้พิมพ์คำสั่ง" } satisfies ApiError);

  const ctl = new AbortController();
  req.on("close", () => { if (!res.writableEnded) ctl.abort(); });

  const started = Date.now();
  let out: ClaudeRun;
  try {
    out = await runClaude(buildPrompt({
      command,
      graph: body.graph ?? { goal: { title: "", detail: "" }, nodes: [], edges: [] },
      selected: body.selected ?? null,
    }), ctl.signal);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[ai]", msg);
    if (res.writableEnded) return;
    return sendJson(res, 502, { error: msg } satisfies ApiError);
  }

  const parsed = extractJson(out.text) as Partial<AiResponse> | null;
  if (!parsed || typeof parsed !== "object") {
    console.error("[ai] reply was not JSON:", out.text.slice(0, 300));
    return sendJson(res, 502, {
      error: "Claude ตอบกลับมาในรูปแบบที่อ่านไม่ออก ลองสั่งใหม่ให้สั้นลง",
      raw: out.text.slice(0, 600),
    } satisfies ApiError);
  }

  const ops = Array.isArray(parsed.ops) ? parsed.ops : [];
  console.log(`[ai] ${Date.now() - started}ms  ops=${ops.length}  cost=${out.costUsd ?? "?"}`);
  return sendJson(res, 200, {
    message: typeof parsed.message === "string" ? parsed.message : "",
    ops,
    costUsd: out.costUsd,
  } satisfies AiResponse);
}

/* ---------------- server ---------------- */

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const p = url.pathname;

  try {
    if (p === "/api/health") {
      return sendJson(res, 200, {
        app: "spider-process",
        claude: await checkClaude(),
        model: CLAUDE_MODEL || "(ค่าเริ่มต้นของ claude CLI)",
      } satisfies HealthResponse);
    }
    if (p === "/api/boards" || p.startsWith("/api/boards/")) return handleBoards(req, res, url);
    if (p === "/api/graph" && req.method === "GET") {
      const id = await resolveBoard(url);
      const b = await readBoard(id);
      return sendJson(res, 200, b ? { id, ...b } : { id });
    }
    if (p === "/api/graph" && req.method === "PUT") return handleGraphPut(req, res, url);
    if (p === "/api/ai" && req.method === "POST") return handleAi(req, res);

    if (p.startsWith("/api/")) return sendJson(res, 404, { error: "ไม่มี endpoint นี้" } satisfies ApiError);
    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(res, 405, "method not allowed", "text/plain; charset=utf-8");
    }
    return serveStatic(res, p);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[server]", e);
    if (!res.writableEnded) sendJson(res, 500, { error: msg } satisfies ApiError);
  }
});

/** PostgreSQL when DATABASE_URL says so; falling back to files rather than refusing to start. */
async function openStore(): Promise<Store> {
  if (!DATABASE_URL) return fileStore(DATA);
  try {
    const pgStore = await postgresStore(DATABASE_URL);
    return pgStore;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`  ⚠ ต่อฐานข้อมูลไม่ได้ (${msg})`);
    console.error("    ใช้ไฟล์ใน data/boards/ แทนไปก่อน แก้ DATABASE_URL ใน .env แล้วรันใหม่");
    return fileStore(DATA);
  }
}

server.listen(PORT, HOST, async () => {
  const ok = await checkClaude();
  console.log(`Spider Process  →  http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  store = await openStore();
  await seedFromDisk();
  const rows = await listBoards();
  console.log(`  เก็บข้อมูลที่  ${store.describe()}`);
  console.log(`  โปรเจค        ${rows.length} อัน`);
  console.log(ok
    ? `  claude CLI    พร้อมใช้งาน${CLAUDE_MODEL ? ` (model: ${CLAUDE_MODEL})` : ""}`
    : `  claude CLI    เรียก "${CLAUDE_BIN}" ไม่ได้ — ปุ่มสั่ง AI จะถูกปิดไว้`);
});
