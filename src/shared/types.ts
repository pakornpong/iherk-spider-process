/**
 * The data model, shared by the server and the page.
 *
 * `Op` is the contract Claude answers with: the server validates nothing
 * beyond shape, so the page treats every field as untrusted and clamps it
 * (see applyOps in app/main.ts).
 */

/**
 * Two families in one map: a breakdown (project → module → function, nested as
 * deep as you like) and the flow kinds that describe how work moves.
 */
export type NodeKind =
  | "project" | "module" | "function"
  | "input" | "output"
  | "start" | "process" | "decision" | "gateway" | "data" | "end";
export type NodeStatus = "idea" | "todo" | "doing" | "blocked" | "done";
export type EdgeHue = "cyan" | "amber" | "mint" | "violet" | "rose";

export interface FlowNode {
  id: string;
  title: string;
  detail: string;
  kind: NodeKind;
  status: NodeStatus;
  owner: string;
  /** Canvas position. Written by auto-layout unless `pinned`. */
  x: number;
  y: number;
  /** True once a human has dragged it, or it was placed deliberately. */
  pinned?: boolean;
  /**
   * The node this one lives inside. Absent means the top level. Double-clicking
   * a module or function opens its inside, which is just the nodes whose
   * `parent` is that node — one flat list, filtered by where you are.
   */
  parent?: string;
}

/** Which side of a node an edge end attaches to. */
export type EdgeSide = "left" | "right" | "top" | "bottom";

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  /** Condition shown on the line, e.g. "ผ่าน" / "ไม่ผ่าน". */
  label: string;
  hue?: EdgeHue;
  /**
   * Where the line attaches. Unset means the app picks the side from where the
   * two nodes sit; set once a person drags the handle, and cleared again by
   * "คืนค่าอัตโนมัติ". `t` is the offset along that side, -0.45 … 0.45.
   */
  fromSide?: EdgeSide;
  fromT?: number;
  toSide?: EdgeSide;
  toT?: number;
  /** Same level as the nodes it joins; absent means the top level. */
  parent?: string;
}

export interface Goal {
  title: string;
  detail: string;
}

export interface Graph {
  goal: Goal;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/**
 * A graph as it arrives from storage: older files, another client's write, or
 * a hand-edited data/graph.json may be missing anything but the identifiers,
 * so the page fills the gaps when it loads one.
 */
export type NodeInput = Partial<FlowNode> & { id: string };
export type EdgeInput = Partial<FlowEdge> & { from: string; to: string };
export interface GraphInput {
  goal?: Goal;
  nodes?: NodeInput[];
  edges?: EdgeInput[];
}

export interface ActivityItem {
  /** Epoch ms. */
  t: number;
  who: "me" | "ai";
  /** Opaque viewer id from the `user` capability, or the browser's own id on the Node server. */
  uid: string;
  /** Display name at the time, so the log still reads after that person has left. */
  name?: string;
  text: string;
}

/** One project, as the server stores it in data/boards/<id>.json. */
export interface StoredGraph extends Graph {
  name: string;
  activity: ActivityItem[];
  savedAt: string;
  /** Bumped on every write; a client sends the one it built on so the server can merge. */
  rev?: number;
}

/** A row in the project switcher — enough to list projects without loading them. */
export interface BoardMeta {
  id: string;
  name: string;
  nodes: number;
  edges: number;
  savedAt: string;
}

/* ---------- several people at once ---------- */

/** Someone with this board open right now. */
export interface Peer {
  /** One per browser tab. */
  client: string;
  name: string;
  /** The node they have picked, if any. */
  sel: string | null;
}

/** `POST /api/graph/patch` — only what changed since revision `base`. */
export interface PatchRequest {
  base: number;
  client: string;
  patch: import("./merge.ts").GraphPatch;
  /** New activity lines, newest first. */
  log?: ActivityItem[];
}

/* ---------- what Claude is asked to return ---------- */

export interface AddNodeOp {
  op: "add_node";
  id?: string;
  title?: string;
  detail?: string;
  kind?: string;
  status?: string;
  owner?: string;
  /** Ids of nodes that feed this one. */
  after?: string[] | string;
  label?: string;
}
export interface UpdateNodeOp {
  op: "update_node";
  id: string;
  title?: string;
  detail?: string;
  kind?: string;
  status?: string;
  owner?: string;
}
export interface DeleteNodeOp { op: "delete_node"; id: string }
export interface ConnectOp { op: "connect"; from: string; to: string; label?: string }
export interface DisconnectOp { op: "disconnect"; from: string; to: string }
export interface SetGoalOp { op: "set_goal"; title?: string; detail?: string }

export type Op = AddNodeOp | UpdateNodeOp | DeleteNodeOp | ConnectOp | DisconnectOp | SetGoalOp;

/** Claude's reply, after the JSON has been pulled out of the text. */
export interface AiReply {
  message: string;
  ops: Op[];
}

/* ---------- HTTP ---------- */

export interface HealthResponse {
  app: "spider-process";
  claude: boolean;
  model: string;
  /** Where boards are kept: "postgres" or "files" (empty while still starting). */
  storage?: "postgres" | "files" | "";
}

export interface AiRequest {
  command: string;
  graph: Pick<Graph, "goal"> & {
    nodes: Array<Pick<FlowNode, "id" | "title" | "detail" | "kind" | "status" | "owner">>;
    edges: Array<Pick<FlowEdge, "from" | "to" | "label">>;
  };
  selected: string | null;
}

export interface AiResponse extends AiReply {
  costUsd: number | null;
}

export interface ApiError {
  error: string;
  raw?: string;
}

/** The envelope `claude -p --output-format json` prints. */
export interface ClaudeCliEnvelope {
  type: "result";
  subtype: string;
  is_error: boolean;
  /** The model's text, or the failure reason when is_error. */
  result: string;
  session_id: string;
  total_cost_usd: number | null;
  duration_ms: number;
  num_turns: number;
}
