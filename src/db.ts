// Where projects live.
//
// With DATABASE_URL set, that is PostgreSQL: one row per project, the map
// itself held as jsonb. Without it, the same projects are plain JSON files
// under data/boards/, so the app still runs with nothing installed.
//
// Both ends speak the same four calls, so the server never knows which it got.

import { readFile, writeFile, rename, mkdir, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";

import type { BoardMeta, StoredGraph } from "./shared/types.ts";

export interface Store {
  kind: "postgres" | "files";
  describe(): string;
  list(): Promise<BoardMeta[]>;
  read(id: string): Promise<StoredGraph | null>;
  write(id: string, board: StoredGraph): Promise<void>;
  remove(id: string): Promise<void>;
  close(): Promise<void>;
}

const countOf = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/* ---------------- PostgreSQL ---------------- */

const SCHEMA = `
create table if not exists boards (
  id         text primary key,
  name       text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists boards_name_idx on boards (name);
alter table boards add column if not exists rev bigint not null default 0;
`;

export async function postgresStore(url: string): Promise<Store> {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  await pool.query(SCHEMA);   // throws here if the database cannot be reached

  const shape = (id: string, name: string, data: Record<string, unknown>, at: string, rev: number): StoredGraph => ({
    name,
    goal: (data["goal"] as StoredGraph["goal"]) ?? { title: "", detail: "" },
    nodes: (data["nodes"] as StoredGraph["nodes"]) ?? [],
    edges: (data["edges"] as StoredGraph["edges"]) ?? [],
    activity: (data["activity"] as StoredGraph["activity"]) ?? [],
    savedAt: at,
    rev,
  });

  return {
    kind: "postgres",
    describe: () => `PostgreSQL · ${url.replace(/\/\/[^@]*@/, "//***@")}`,

    async list(): Promise<BoardMeta[]> {
      const { rows } = await pool.query<{ id: string; name: string; nodes: string; edges: string; updated_at: Date }>(
        `select id, name,
                coalesce(jsonb_array_length(data->'nodes'), 0) as nodes,
                coalesce(jsonb_array_length(data->'edges'), 0) as edges,
                updated_at
           from boards order by name`,
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        nodes: Number(r.nodes),
        edges: Number(r.edges),
        savedAt: r.updated_at.toISOString(),
      }));
    },

    async read(id: string): Promise<StoredGraph | null> {
      const { rows } = await pool.query<{ name: string; data: Record<string, unknown>; updated_at: Date; rev: string }>(
        "select name, data, updated_at, rev from boards where id = $1", [id],
      );
      const r = rows[0];
      return r ? shape(id, r.name, r.data, r.updated_at.toISOString(), Number(r.rev)) : null;
    },

    async write(id: string, b: StoredGraph): Promise<void> {
      await pool.query(
        `insert into boards (id, name, data, rev, updated_at)
              values ($1, $2, $3::jsonb, $4, now())
         on conflict (id) do update
              set name = excluded.name, data = excluded.data, rev = excluded.rev, updated_at = now()`,
        [id, b.name, JSON.stringify({ goal: b.goal, nodes: b.nodes, edges: b.edges, activity: b.activity }), b.rev ?? 0],
      );
    },

    async remove(id: string): Promise<void> {
      await pool.query("delete from boards where id = $1", [id]);
    },

    close: () => pool.end(),
  };
}

/* ---------------- JSON files ---------------- */

export function fileStore(dataDir: string): Store {
  const dir = join(dataDir, "boards");
  const fileFor = (id: string): string => join(dir, id + ".json");

  const read = async (id: string): Promise<StoredGraph | null> => {
    try {
      return JSON.parse(await readFile(fileFor(id), "utf8")) as StoredGraph;
    } catch {
      return null;
    }
  };

  return {
    kind: "files",
    describe: () => dir,
    read,

    async list(): Promise<BoardMeta[]> {
      await mkdir(dir, { recursive: true });
      const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
      const rows: BoardMeta[] = [];
      for (const f of files) {
        const id = f.slice(0, -5);
        const b = await read(id);
        if (!b) continue;
        rows.push({
          id,
          name: b.name || "ไม่มีชื่อ",
          nodes: countOf(b.nodes),
          edges: countOf(b.edges),
          savedAt: b.savedAt || "",
        });
      }
      rows.sort((a, b) => a.name.localeCompare(b.name, "th"));
      return rows;
    },

    async write(id: string, b: StoredGraph): Promise<void> {
      await mkdir(dir, { recursive: true });
      const tmp = fileFor(id) + ".tmp";
      await writeFile(tmp, JSON.stringify(b, null, 2), "utf8");
      await rename(tmp, fileFor(id));   // atomic: a reader never sees half a file
    },

    async remove(id: string): Promise<void> {
      await unlink(fileFor(id)).catch(() => {});
    },

    close: () => Promise.resolve(),
  };
}

/* ---------------- what is already on disk ---------------- */

/**
 * Projects sitting in data/, for seeding a fresh database: the per-project
 * files, or the single map from before projects existed.
 */
export async function boardsOnDisk(dataDir: string): Promise<Array<{ id: string; board: StoredGraph }>> {
  const files = fileStore(dataDir);
  const out: Array<{ id: string; board: StoredGraph }> = [];
  for (const row of await files.list()) {
    const b = await files.read(row.id);
    if (b) out.push({ id: row.id, board: b });
  }
  if (out.length) return out;

  try {
    const old = JSON.parse(await readFile(join(dataDir, "graph.json"), "utf8")) as Partial<StoredGraph>;
    if (Array.isArray(old.nodes)) {
      out.push({
        id: "b" + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4),
        board: {
          name: old.goal?.title || "โปรเจคแรก",
          goal: old.goal ?? { title: "", detail: "" },
          nodes: old.nodes,
          edges: Array.isArray(old.edges) ? old.edges : [],
          activity: Array.isArray(old.activity) ? old.activity : [],
          savedAt: new Date().toISOString(),
        },
      });
    }
  } catch { /* nothing to carry over */ }
  return out;
}
