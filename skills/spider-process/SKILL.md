---
name: spider-process
description: Read and edit Spider Process flow maps — the team's web app (localhost:4300) where people and AI build process flows (start → process → decision → end) and project breakdowns (project → module → function) together. Use this skill whenever the user wants to see, draw, extend, restructure or update a flow map, process map, workflow diagram or project breakdown in Spider; mentions "spider", "ผัง", "ผังงาน", "ผังกระบวนการ", "flow", "เพิ่มจุด", "แตกโมดูล" or a board/project in that app; asks to turn a codebase, a document, meeting notes or a plan into a map; or wants task statuses/owners on the map updated — even when they don't name the app.
---

# Spider Process

Spider Process is a flow-map web app. Each **board** (project) holds one map: **nodes** (boxes)
joined by **edges** (arrows), plus a **goal**. People drag things around in the browser at
<http://localhost:4300>; you work on the very same data through its HTTP API. Every browser that
has the board open picks your change up within a second, so edits are live in front of
people — work carefully and tell the user what you changed.

People may be editing the same board while you work. `apply` sends the revision it read, and the
server merges your change field by field over whatever they saved meanwhile, so you never wipe
their work and don't need to retry. Only the same field of the same node is "last save wins".

Use the bundled CLI for everything. It reads the map in a form you can reason about, and it
applies edits with the same rules the web page uses, so you never have to hand-craft the whole
board JSON (which is easy to get wrong and would overwrite people's work):

```bash
node <this-skill-dir>/scripts/spider.mjs help
```

Any Node 18+ runs it; no install needed. It talks to `$SPIDER_URL` or `http://127.0.0.1:4300`.

## The workflow

1. **Check the server and pick the board.**
   `spider.mjs health` then `spider.mjs boards`. A *new* map gets its own board:
   `spider.mjs new-board "<name>"` — never clear out an existing board to make room. Otherwise,
   if the user didn't say which board and there is more than one, pick the one whose name
   clearly matches or ask. Pass it as `--board <id or exact name>` on every later command;
   without it the server falls back to its first board.
2. **Read the current map before changing it.** `spider.mjs show --board <id>` prints every level
   with node ids, kind, status, owner, detail and edges. Reuse existing ids; don't recreate
   what is already there.
3. **Write the change as a list of ops** (below), the smallest change that does the job.
4. **Dry-run anything non-trivial**, then apply with a short Thai `--note` (it shows in the
   app's activity log as an AI entry). Ops can come from a file or straight from stdin:

   ```bash
   S=<this-skill-dir>/scripts/spider.mjs
   node $S apply --board bhvopt0x3fs --dry-run - <<'EOF'
   [{"op": "add_node", "id": "sec", "title": "ตรวจความปลอดภัย", "after": "n16", "before": "n12"}]
   EOF
   ```

   Read `warnings` and `skipped` — they name ops that pointed at ids that don't exist, unknown
   kinds, and so on. Fix and repeat; then run the same command without `--dry-run`, adding
   `--note "เพิ่มขั้นตรวจความปลอดภัย"`.
5. **Verify** with `show` again, then tell the user in a sentence or two what changed and that
   they can see it at <http://localhost:4300> (the board picker is top-left). If you made a
   judgment call they might not expect — which existing step a "go back and fix" loop returns
   to, say — name it, so they can redirect you.

`apply` exits with code 2 when some ops were skipped (the rest were still saved), and refuses to
save if someone else saved the board while it was working — just run it again in that case.

## The data model

### Node kinds — two families on one map

| Family | Kinds | Use for |
|---|---|---|
| Breakdown | `project`, `module`, `function` | What a system is made of. These are containers: double-clicking one in the app opens a level inside it. |
| Flow | `start`, `process`, `decision`, `gateway`, `data`, `end` | How work moves, step by step. |
| Function ports | `input`, `output` | The two ends inside a `function`: what it takes in and what it hands back. |

- `start` / `end` — first and last step of a flow (pill shape).
- `process` — a task someone does. The default.
- `decision` — a yes/no or multi-way choice. Give each outgoing edge a `label` (`"ผ่าน"`, `"ไม่ผ่าน"`).
- `gateway` — split work into parallel branches, or wait for parallel branches to join.
- `data` — a document, report or record that a step produces or reads.

A decision's branches can simply meet again at one node (two "reject" paths ending at the same
`end`); a `gateway` is only for work that really runs in parallel.

### Status and owner — tracking real work

`idea` (ไอเดีย) · `todo` (รอเริ่ม, the default) · `doing` (กำลังทำ) · `blocked` (ติดปัญหา) · `done` (เสร็จแล้ว)

Each node shows its status as a coloured mark, so status means *how far this step has actually
got*. When you're describing how a process works rather than tracking live work, leave status
out (it defaults to `todo`) unless the user tells you what's done; don't invent progress.
`owner` is who does the step — the team or role name people use ("ทีม QA", "ฝ่ายบัญชี"),
not made-up personal names.

### Levels: `parent`

A node with `parent: "<id>"` lives *inside* that node (a project's modules, a module's functions,
a function's steps). No `parent` = the top level. Edges join nodes **on the same level**; an edge
between levels is stored but only drawn on the target's level, so don't rely on one. Deleting a
container deletes everything inside it.

### Field limits

The app clamps these, so keep within them rather than lose the end of the text:
title 80 chars · detail 500 · owner 60 · edge label 30 · goal title 100, goal detail 300.

## Ops

Put them in a JSON array (or `{"note": "...", "ops": [...]}`). They run in order, so an op can
use any id that exists already or was added by an earlier op in the same batch.

```json
[
  {"op": "set_goal", "title": "เปิดตัวฟีเจอร์ใหม่", "detail": "ตั้งแต่รับโจทย์จนติดตามผล"},

  {"op": "add_node", "id": "qa", "title": "ทดสอบรวม", "kind": "process", "status": "todo",
   "owner": "ทีม QA", "detail": "ทดสอบทุกเคสบน staging", "after": ["n8"]},
  {"op": "add_node", "id": "ok", "title": "ผ่าน QA ไหม", "kind": "decision", "after": "qa"},
  {"op": "add_node", "id": "fix", "title": "แก้บั๊ก", "after": ["ok"], "label": "ไม่ผ่าน"},
  {"op": "connect", "from": "fix", "to": "qa", "label": "ส่งทดสอบใหม่"},

  {"op": "add_node", "id": "sec", "title": "ตรวจความปลอดภัย", "after": "n16", "before": "n12"},

  {"op": "add_node", "id": "pay", "title": "ชำระเงิน", "kind": "module", "parent": "shop"},

  {"op": "update_node", "id": "n3", "status": "done", "owner": "ดีไซเนอร์"},
  {"op": "disconnect", "from": "n2", "to": "n4"},
  {"op": "delete_node", "id": "n11"}
]
```

- **`add_node`** — `id` is yours to choose (short, e.g. `qa`, `m_pay`); if it's taken the CLI
  issues a fresh one and reports the mapping under `ids`. Later ops in the same batch may use
  your id either way. `after` lists the nodes that feed this one (an edge from each), `label`
  goes on those edges. `before` lists the nodes this one feeds — and where an `after` node
  already led straight to a `before` node, that direct line is removed, so `after` + `before`
  together **insert a step between two connected ones** without leaving a shortcut around it
  (the old line's label moves to the new outgoing edge). `parent` puts it inside a node; `--parent <id>` on the command line sets
  that for every `add_node` that has none (`"parent": null` forces top level).
- **`update_node`** — only the fields you pass change (`title`, `detail`, `kind`, `status`, `owner`).
- **`connect` / `disconnect`** — by node ids; duplicates and self-loops are skipped.
- **`delete_node`** — removes the node, its edges, and anything inside it.
- **`set_goal`** — the board's goal line.

New nodes get positioned for you: on a map nobody has arranged by hand the app lays it out
itself; on an arranged map they go beside the node that feeds them. People can press "จัดผัง"
in the app to tidy up.

## Making a good map

The people reading these maps work in Thai, so write titles, details, owners and labels in
Thai unless the board is already in another language — match what's there.

- **Title** = a short verb phrase for the step ("ออกแบบฐานข้อมูล"), not a sentence.
- **Detail** = one line on what happens in that step and what it produces. Every new node gets
  one; a box with only a title tells the next reader nothing.
- **Connect everything you add.** A node with no edges in a flow is almost always a mistake.
- One `start`, at least one `end`. Every `decision` has 2+ labelled exits. Parallel work splits
  at a `gateway` and joins at another `gateway`.
- Prefer editing what exists (`update_node`, `connect`) over adding near-duplicates.
- For a project breakdown: one `project` at the top, `module`s inside it (`parent` = project
  id), `function`s inside modules, and if useful, the flow of a function's steps inside the
  function between an `input` and an `output`. Connect modules to show what depends on what.
- Large maps: build in a few batches (skeleton first, then details) and `show` in between,
  rather than one 80-op batch you can't check.

## Boards

- `spider.mjs new-board "<name>"` creates an empty board and prints its id — do this when the
  user asks for a new map rather than wiping an existing one.
- `spider.mjs rename-board --board <id> "<name>"`.
- Deleting a whole board is not in the CLI on purpose: it's irreversible for the team. If the
  user really wants one gone, tell them to use the trash button in the app, or confirm with
  them explicitly before calling `DELETE /api/boards/<id>`.

## Things to be careful about

- **Humans may be editing right now.** Keep batches focused, and don't "clean up" nodes you
  weren't asked about — that grey "จุดใหม่" box may be someone's work in progress. If a
  change would remove or rewrite much of an existing map, describe it and ask first.
- **Don't PUT `/api/graph` yourself.** It replaces the entire board, and a stale copy silently
  erases whatever people did since you read it. `apply` re-checks before saving; a hand-made
  PUT doesn't.
- `show` may print notes about nodes whose parent no longer exists or edges to missing nodes.
  That's leftover data; mention it to the user rather than fixing it unasked.

## If something's wrong

| Symptom | Cause / fix |
|---|---|
| `ต่อ http://127.0.0.1:4300 ไม่ได้` | The server isn't running. It lives in `~/Documents/IHERK/iherk-spider-process`; start it with `npm start` there (or ask the user to). |
| A board id from earlier gives 404 | It was deleted or mistyped — run `boards` again. |
| `ผังถูกแก้จากที่อื่นระหว่างทาง` | Someone saved meanwhile. Re-run `show`, check your ops still make sense, `apply` again. |
| User says they don't see the change | Wrong board selected in the app's picker, or the browser has unsaved edits of its own (it pauses syncing until those save). |

## Raw HTTP, for reference

If Node isn't available: `GET /api/health`, `GET /api/boards`, `POST /api/boards {"name"}`,
`PATCH /api/boards/<id> {"name"}`, `GET /api/graph?board=<id>` (full board JSON). The write side
is `PUT /api/graph?board=<id>` with the complete `{name, goal, nodes, edges, activity}` — read
the warning above before using it. Node fields: `id, title, detail, kind, status, owner, x, y,
pinned, parent?`; edge fields: `id, from, to, label, parent?` (plus optional `hue`, `fromSide`,
`fromT`, `toSide`, `toT` that the app manages — keep them as they are).
