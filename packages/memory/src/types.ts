/**
 * Kinds of memory:
 * - `rule`: an instruction from the user ("always test the dark theme too"). The agent follows it.
 * - `fact`: something learned about the app under test or how to test it. A hint the agent checks.
 * - `episode`: what one session did and left open, written by MobPilot when the session ends.
 */
export type MemoryKind = 'rule' | 'fact' | 'episode';

/** `all`: every project. `project`: one project (`projectId`). */
export type MemoryScope = 'all' | 'project';

/**
 * - `active`: given to agents.
 * - `review`: held until the user approves it (an instruction that did not come from the user).
 * - `replaced`: a newer memory took its place (`replacedBy`).
 * - `archived`: unused for a long time (tidy), or closed by the user.
 * - `forgotten`: forgotten by the agent or the user; can be undone until it is purged.
 * Only `active` memories ever reach an agent.
 */
export type MemoryStatus = 'active' | 'review' | 'replaced' | 'archived' | 'forgotten';

/**
 * Where it came from: `you` (the user's own words, checked against their messages, or approved by them),
 * `agent` (the agent's own finding), `app` (text the agent read on the app, a web page, a log or a file).
 */
export type MemoryTrust = 'you' | 'agent' | 'app';

export type MemoryActor = 'you' | 'agent' | 'mobpilot';

export interface Memory {
  id: string;
  kind: MemoryKind;
  scope: MemoryScope;
  /** Set when `scope` is `project`. */
  projectId?: string;
  /** The project of the session it was learned in. */
  originProjectId?: string;
  title: string;
  body: string;
  /** For a rule: the user's own words it came from. */
  quote?: string;
  status: MemoryStatus;
  /** Why it waits for review. */
  reviewReason?: string;
  trust: MemoryTrust;
  sourceSessionId?: string;
  sourceSeq?: number;
  createdAt: string;
  updatedAt: string;
  replacedBy?: string;
  /** When it stopped applying (replaced, archived or forgotten). */
  validTo?: string;
  pinned: boolean;
  /** Times a search (`recall`) returned it. */
  useCount: number;
  lastUsedAt?: string;
  /** Times it went into a session's opening brief or updates. */
  shownCount: number;
  lastShownAt?: string;
  /** What it is about, e.g. "screen: Checkout". */
  about: string[];
}

export interface EntityRef { kind: string; name: string }

/** What an agent (or the user) asks to save. */
export interface RememberInput {
  kind: 'rule' | 'fact';
  scope: MemoryScope;
  /** The project of the session saving it (required for `project` scope, recorded as the origin otherwise). */
  projectId?: string;
  title: string;
  body: string;
  /** Where the agent says it came from: the user's words, its own finding, or text on the app. */
  from: 'user' | 'agent' | 'app';
  /** With `from: 'user'`: the user's exact words. */
  quote?: string;
  about?: string[];
  /** The memory this one corrects or updates. */
  replaces?: string;
  sessionId?: string;
  seq?: number;
}

export interface RememberResult {
  memory: Memory;
  /** `saved`; `duplicate` (an identical one existed and is returned); `updated` (it replaced `replaces`). */
  outcome: 'saved' | 'duplicate' | 'updated';
  /** Up to five similar memories, so the agent can update one instead of adding another. */
  similar: { id: string; title: string; kind: MemoryKind; scope: MemoryScope }[];
  /** Plain-language notes: trimmed text, why it waits for review, why the scope changed. */
  notes: string[];
}

export interface SessionInfo {
  id: string;
  projectId: string;
  title: string;
  mode?: string;
  harness?: string;
  model?: string;
  status?: string;
  conversationId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionHit {
  sessionId: string;
  title: string;
  at: string;
  seq: number;
  role: 'you' | 'agent' | 'app';
  snippet: string;
}

export interface MemoryHit { memory: Memory; score: number }

export interface RecallResult {
  memories: MemoryHit[];
  sessions: SessionHit[];
}

export interface MemoryChange {
  n: number;
  batch: string;
  memoryId: string;
  at: string;
  actor: MemoryActor;
  action: string;
  before?: Partial<Memory>;
  after?: Partial<Memory>;
  sessionId?: string;
  note?: string;
  undoneAt?: string;
}

export interface MemoryFilter {
  /** Only memories that reach this project (its own and those for all projects). */
  projectId?: string;
  /** `all`: only those for all projects; `project`: only one project's. */
  scope?: MemoryScope;
  kind?: MemoryKind;
  status?: MemoryStatus | 'closed';
  trust?: MemoryTrust;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface TidyReport {
  merged: number;
  archived: number;
  purged: number;
  /** Rules that say the same in two or more projects: "Use for all projects?". */
  suggestions: { ids: string[]; projects: string[]; title: string }[];
}

export interface GraphNode {
  id: string;
  kind: 'project' | 'all' | 'session' | 'rule' | 'fact' | 'episode' | 'entity';
  label: string;
  /** A memory's status, a session's status. */
  status?: string;
  projectId?: string;
  /** Memory id or session id the node stands for. */
  ref?: string;
  /** How many memories touch it (entities) or how often it was used (memories). */
  weight: number;
  x?: number;
  y?: number;
}

export interface GraphEdge { source: string; target: string; kind: 'scope' | 'session' | 'source' | 'about' | 'replaces' }

export interface MemoryGraph { nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean }

export interface MemoryStats {
  memories: number;
  rules: number;
  facts: number;
  episodes: number;
  review: number;
  sessions: number;
  /** Average size of the opening brief, in characters and estimated tokens (last 100 briefs). */
  avgBriefChars: number;
  avgBriefTokens: number;
  briefs: number;
  recalls: number;
  /** Share of searches that found something. */
  recallHitRate: number;
}
