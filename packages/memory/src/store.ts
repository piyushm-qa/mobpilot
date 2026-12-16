import { randomBytes } from 'node:crypto';
import type { StoredEvent } from '@mobpilot/shared';
import { openSqlite, type MemoryDb, type SqlParam } from './db';
import type { Episode } from './episode';
import {
  LIMITS, clean, contentHash, contentWords, cut, ftsQuery, jaccard, needsReview, oneLine, parseEntity, quoteHolds,
} from './guard';
import { migrate } from './schema';
import type {
  GraphEdge, GraphNode, Memory, MemoryActor, MemoryChange, MemoryFilter, MemoryGraph, MemoryHit, MemoryKind,
  MemoryScope, MemoryStats, MemoryStatus, MemoryTrust, RecallResult, RememberInput, RememberResult, SessionHit,
  SessionInfo, TidyReport,
} from './types';

/** A request the memory can't do, in words the agent or the user can act on. */
export class MemoryError extends Error {
  constructor(message: string, readonly code: 'not-found' | 'not-allowed' | 'invalid' | 'limit' = 'invalid') {
    super(message);
  }
}

export interface MemoryStoreOptions {
  now?: () => Date;
  /** Values that must never be stored, such as the projects' test-account passwords. */
  secrets?: () => Iterable<string>;
}

interface Row {
  n: number; id: string; kind: MemoryKind; scope: MemoryScope; project_id: string | null; origin_project_id: string | null;
  title: string; body: string; tags: string; quote: string | null; status: MemoryStatus; review_reason: string | null;
  trust: MemoryTrust; source_session_id: string | null; source_seq: number | null; created_at: string; updated_at: string;
  replaced_by: string | null; valid_to: string | null; pinned: number; use_count: number; last_used_at: string | null;
  shown_count: number; last_shown_at: string | null; hash: string;
}

/** The fields a change records, so it can be shown and undone. */
type Snapshot = Pick<Memory, 'kind' | 'scope' | 'projectId' | 'title' | 'body' | 'status' | 'trust' | 'pinned' | 'replacedBy' | 'validTo' | 'reviewReason' | 'about'>;

const DAY = 86_400_000;
/** Agent-learned facts unused this long are archived. */
const ARCHIVE_FACTS_DAYS = 60;
/** Episodes older than this are archived (their session text stays searchable). */
const ARCHIVE_EPISODES_DAYS = 180;
/** Forgotten memories are deleted for good this long after. */
const PURGE_FORGOTTEN_DAYS = 30;

const ROLE_OF = { you: 'you', agent: 'agent', app: 'app' } as const;
const json = (v: unknown): string => { try { return JSON.stringify(v) ?? ''; } catch { return ''; } };
const toolShort = (name: string): string => name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '');
const top = (e: StoredEvent): boolean => !('parentToolUseId' in e && e.parentToolUseId);
const newId = (prefix: string, bytes = 4): string => `${prefix}${randomBytes(bytes).toString('hex')}`;

/** The searchable text of one event, or nothing. Pictures and streaming fragments are left out. */
function eventText(e: StoredEvent): { role: 'you' | 'agent' | 'app'; text: string } | undefined {
  switch (e.kind) {
    case 'user': return { role: 'you', text: e.text };
    case 'answer': {
      const a = e.answer;
      const words = [...(a.approved === true ? ['approved'] : a.approved === false ? ['not approved'] : []), ...(a.selected ?? []), ...(a.text ? [a.text] : [])];
      return words.length ? { role: 'you', text: words.join(' · ') } : undefined;
    }
    case 'text': return e.text.trim() ? { role: 'agent', text: e.text } : undefined;
    case 'question': return { role: 'agent', text: [e.question.header, e.question.question, e.question.options.map((o) => o.label).join(' | ')].filter(Boolean).join('\n') };
    case 'tool_use': return top(e) ? { role: 'agent', text: `${toolShort(e.toolName)} ${cut(json(e.input), 300)}` } : undefined;
    case 'tool_result': return e.text.trim() ? { role: 'app', text: cut(e.text, 1_500) } : undefined;
    case 'result': return e.isError && e.summary ? { role: 'agent', text: cut(e.summary, 500) } : undefined;
    case 'helper': return e.status !== 'running' && e.summary ? { role: 'agent', text: cut(e.summary, 500) } : undefined;
    case 'handoff': return { role: 'agent', text: cut(`${e.handoff.title}: ${e.handoff.check}`, 500) };
    case 'error': return { role: 'app', text: cut(e.message, 500) };
    default: return undefined;
  }
}

export class MemoryStore {
  private readonly now: () => Date;
  private readonly secrets: () => Iterable<string>;

  constructor(private readonly db: MemoryDb, opts: MemoryStoreOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.secrets = opts.secrets ?? (() => []);
    migrate(db);
  }

  /** Opens (or creates) the memory file. Throws `MemoryUnavailable` when this computer's SQLite can't run it. */
  static open(file: string, opts: MemoryStoreOptions = {}): MemoryStore {
    const db = openSqlite(file);
    try {
      return new MemoryStore(db, opts);
    } catch (e) {
      db.close();
      throw e;
    }
  }

  close(): void { this.db.close(); }

  private iso(offsetMs = 0): string { return new Date(this.now().getTime() + offsetMs).toISOString(); }
  private clean(s: string): string { return clean(s, this.secrets()); }

  // ─── Reading ──────────────────────────────────────────────────────────────

  private aboutOf(n: number): string[] {
    return this.db.all<{ kind: string; name: string }>(
      'SELECT e.kind, e.name FROM memory_entities me JOIN entities e ON e.n = me.entity_n WHERE me.memory_n = ? ORDER BY e.kind, e.name', n,
    ).map((e) => (e.kind === 'topic' ? e.name : `${e.kind}: ${e.name}`));
  }

  private toMemory(r: Row): Memory {
    return {
      id: r.id, kind: r.kind, scope: r.scope, title: r.title, body: r.body, status: r.status, trust: r.trust,
      ...(r.project_id ? { projectId: r.project_id } : {}),
      ...(r.origin_project_id ? { originProjectId: r.origin_project_id } : {}),
      ...(r.quote ? { quote: r.quote } : {}),
      ...(r.review_reason ? { reviewReason: r.review_reason } : {}),
      ...(r.source_session_id ? { sourceSessionId: r.source_session_id } : {}),
      ...(r.source_seq != null ? { sourceSeq: r.source_seq } : {}),
      createdAt: r.created_at, updatedAt: r.updated_at,
      ...(r.replaced_by ? { replacedBy: r.replaced_by } : {}),
      ...(r.valid_to ? { validTo: r.valid_to } : {}),
      pinned: r.pinned === 1, useCount: r.use_count, shownCount: r.shown_count,
      ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}),
      ...(r.last_shown_at ? { lastShownAt: r.last_shown_at } : {}),
      about: this.aboutOf(r.n),
    };
  }

  private row(id: string): Row | undefined { return this.db.get<Row>('SELECT * FROM memories WHERE id = ?', id); }

  get(id: string): Memory | undefined {
    const r = this.row(id);
    return r ? this.toMemory(r) : undefined;
  }

  /** The memory, if an agent working on `projectId` may see or change it. Otherwise "not found", so nothing leaks. */
  private visibleRow(id: string, projectId: string | undefined): Row {
    const r = this.row(id);
    if (!r || (r.scope === 'project' && r.project_id !== projectId)) throw new MemoryError(`No memory ${id} for this project.`, 'not-found');
    return r;
  }

  /** For the Memory tab: newest first, or best match first with `query`. */
  list(f: MemoryFilter = {}): { items: Memory[]; total: number } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (f.status === 'closed') where.push("m.status IN ('replaced','archived','forgotten')");
    else if (f.status) { where.push('m.status = ?'); params.push(f.status); }
    else where.push("m.status IN ('active','review')");
    if (f.projectId) { where.push("(m.scope = 'all' OR m.project_id = ?)"); params.push(f.projectId); }
    if (f.scope) { where.push('m.scope = ?'); params.push(f.scope); }
    if (f.kind) { where.push('m.kind = ?'); params.push(f.kind); }
    if (f.trust) { where.push('m.trust = ?'); params.push(f.trust); }
    const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
    const offset = Math.max(f.offset ?? 0, 0);
    const q = f.query ? ftsQuery(f.query) : undefined;
    if (f.query && !q) return { items: [], total: 0 };
    const from = q ? 'memories_fts JOIN memories m ON m.n = memories_fts.rowid' : 'memories m';
    if (q) { where.unshift('memories_fts MATCH ?'); params.unshift(q); }
    const cond = where.join(' AND ');
    const total = this.db.get<{ c: number }>(`SELECT count(*) AS c FROM ${from} WHERE ${cond}`, ...params)?.c ?? 0;
    const order = q ? 'bm25(memories_fts, 4.0, 1.0, 2.0)' : "CASE m.status WHEN 'review' THEN 0 ELSE 1 END, m.updated_at DESC";
    const rows = this.db.all<Row>(`SELECT m.* FROM ${from} WHERE ${cond} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, offset);
    return { items: rows.map((r) => this.toMemory(r)), total };
  }

  history(id: string): MemoryChange[] {
    return this.db.all<{ n: number; batch: string; memory_id: string; at: string; actor: MemoryActor; action: string; before: string | null; after: string | null; session_id: string | null; note: string | null; undone_at: string | null }>(
      'SELECT * FROM memory_events WHERE memory_id = ? ORDER BY n DESC LIMIT 100', id,
    ).map((e) => ({
      n: e.n, batch: e.batch, memoryId: e.memory_id, at: e.at, actor: e.actor, action: e.action,
      ...(e.before ? { before: JSON.parse(e.before) as Partial<Memory> } : {}),
      ...(e.after ? { after: JSON.parse(e.after) as Partial<Memory> } : {}),
      ...(e.session_id ? { sessionId: e.session_id } : {}),
      ...(e.note ? { note: e.note } : {}),
      ...(e.undone_at ? { undoneAt: e.undone_at } : {}),
    }));
  }

  // ─── Changing, with history ───────────────────────────────────────────────

  private snapshot(id: string): Snapshot | undefined {
    const m = this.get(id);
    if (!m) return undefined;
    return {
      kind: m.kind, scope: m.scope, projectId: m.projectId, title: m.title, body: m.body, status: m.status, trust: m.trust,
      pinned: m.pinned, replacedBy: m.replacedBy, validTo: m.validTo, reviewReason: m.reviewReason, about: m.about,
    };
  }

  private log(batch: string, memoryId: string, actor: MemoryActor, action: string, before: Snapshot | undefined, sessionId?: string, note?: string): void {
    const after = this.snapshot(memoryId);
    this.db.run(
      'INSERT INTO memory_events (batch, memory_id, at, actor, action, before, after, session_id, note) VALUES (?,?,?,?,?,?,?,?,?)',
      batch, memoryId, this.iso(), actor, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, sessionId, note,
    );
  }

  private setAbout(n: number, projectId: string | null, about: readonly string[]): void {
    this.db.run('DELETE FROM memory_entities WHERE memory_n = ?', n);
    const names: string[] = [];
    for (const raw of about.slice(0, LIMITS.about)) {
      const ent = parseEntity(this.clean(raw));
      if (!ent) continue;
      this.db.run('INSERT OR IGNORE INTO entities (project_id, kind, name, key) VALUES (?,?,?,?)', projectId, ent.kind, ent.name, ent.key);
      const e = this.db.get<{ n: number }>("SELECT n FROM entities WHERE ifnull(project_id, '') = ifnull(?, '') AND kind = ? AND key = ?", projectId, ent.kind, ent.key);
      if (!e) continue;
      this.db.run('INSERT OR IGNORE INTO memory_entities (memory_n, entity_n) VALUES (?,?)', n, e.n);
      names.push(ent.name);
    }
    this.db.run('UPDATE memories SET tags = ? WHERE n = ?', names.join(' '), n);
  }

  /** Applies a snapshot's fields (an edit, a move, an undo). */
  private apply(id: string, s: Partial<Snapshot>, extra: { trust?: MemoryTrust } = {}, full = false): void {
    const r = this.row(id);
    if (!r) return;
    const kind = s.kind ?? r.kind;
    const scope = s.scope ?? r.scope;
    const projectId = scope === 'all' ? null : (s.projectId ?? r.project_id);
    if (scope === 'project' && !projectId) throw new MemoryError('Pick the project this memory is for.');
    const title = s.title ?? r.title;
    const body = s.body ?? r.body;
    const status = s.status ?? r.status;
    this.db.run(
      `UPDATE memories SET kind = ?, scope = ?, project_id = ?, title = ?, body = ?, status = ?, trust = ?, pinned = ?,
        replaced_by = ?, valid_to = ?, review_reason = ?, hash = ?, updated_at = ? WHERE id = ?`,
      kind, scope, projectId, title, body, status, extra.trust ?? s.trust ?? r.trust,
      (s.pinned ?? r.pinned === 1) ? 1 : 0,
      full || 'replacedBy' in s ? (s.replacedBy ?? null) : r.replaced_by,
      full || 'validTo' in s ? (s.validTo ?? null) : r.valid_to,
      full || 'reviewReason' in s ? (s.reviewReason ?? null) : r.review_reason,
      contentHash(kind, title, body), this.iso(), id,
    );
    if (s.about || (s.scope && s.scope !== r.scope) || (s.projectId && s.projectId !== r.project_id)) {
      this.setAbout(r.n, projectId, s.about ?? this.aboutOf(r.n));
    }
  }

  private insert(m: {
    kind: MemoryKind; scope: MemoryScope; projectId: string | null; originProjectId?: string; title: string; body: string;
    quote?: string; status: MemoryStatus; reviewReason?: string; trust: MemoryTrust; sessionId?: string; seq?: number; about: readonly string[];
  }): string {
    for (let attempt = 0; ; attempt++) {
      const id = newId('m-');
      if (this.row(id)) { if (attempt < 5) continue; throw new Error('Could not make a memory id.'); }
      const at = this.iso();
      const r = this.db.run(
        `INSERT INTO memories (id, kind, scope, project_id, origin_project_id, title, body, quote, status, review_reason, trust,
          source_session_id, source_seq, created_at, updated_at, hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, m.kind, m.scope, m.projectId, m.originProjectId, m.title, m.body, m.quote, m.status, m.reviewReason, m.trust,
        m.sessionId, m.seq, at, at, contentHash(m.kind, m.title, m.body),
      );
      this.setAbout(r.lastInsertRowid, m.projectId, m.about);
      return id;
    }
  }

  // ─── The agent's tools ────────────────────────────────────────────────────

  /** Everything the user wrote in a session (messages and answers), as indexed. */
  saidByUser(sessionId: string): string[] {
    return this.db.all<{ text: string }>("SELECT text FROM session_text WHERE session_id = ? AND role = 'you' ORDER BY seq", sessionId).map((r) => r.text);
  }

  /** Saves a rule or a fact. See {@link RememberResult}. */
  remember(input: RememberInput, actor: MemoryActor = 'agent'): RememberResult {
    return this.db.tx(() => {
      const notes: string[] = [];
      if (input.kind !== 'rule' && input.kind !== 'fact') throw new MemoryError('A memory is a rule or a fact.');
      if (actor === 'agent' && input.sessionId) {
        const saved = this.db.get<{ c: number }>("SELECT count(*) AS c FROM memory_events WHERE session_id = ? AND actor = 'agent' AND action = 'create'", input.sessionId)?.c ?? 0;
        if (saved >= LIMITS.perSession) throw new MemoryError(`This session already saved ${saved} memories, the most one session may. Update an existing memory instead (replaces).`, 'limit');
      }

      const rawTitle = oneLine(this.clean(input.title ?? ''), 10_000);
      const rawBody = this.clean(input.body ?? '').trim();
      if (!rawTitle) throw new MemoryError('Give the memory a short title.');
      const title = oneLine(rawTitle, LIMITS.title);
      const body = cut(rawBody || rawTitle, LIMITS.body);
      if (title !== rawTitle) notes.push(`The title was cut to ${LIMITS.title} characters.`);
      if (rawBody.length > LIMITS.body) notes.push(`The text was cut to ${LIMITS.body} characters.`);
      const quote = input.quote ? cut(oneLine(this.clean(input.quote), 10_000), LIMITS.quote) : undefined;

      // Whose it is. Only words the user really wrote (or the user acting in the Memory tab) count as theirs.
      let trust: MemoryTrust;
      if (actor === 'you') trust = 'you';
      else if (input.from === 'user') {
        const holds = !!input.sessionId && quoteHolds(quote, this.saidByUser(input.sessionId), `${title}\n${body}`);
        trust = holds ? 'you' : 'agent';
        if (!holds) notes.push(quote ? "The quote isn't in the user's messages in this session (or doesn't match the memory), so it is saved as your own finding." : "There is no quote of the user's words, so it is saved as your own finding.");
      } else trust = input.from === 'app' ? 'app' : 'agent';

      // Where it applies. Text read on the app is about that app only.
      let scope: MemoryScope = input.scope === 'all' ? 'all' : 'project';
      if (scope === 'all' && trust === 'app') { scope = 'project'; notes.push('Text read on the app is saved for this project only.'); }
      if (scope === 'project' && !input.projectId) throw new MemoryError('A memory for one project needs the project.');
      const projectId = scope === 'project' ? input.projectId! : null;

      // Whether it reaches agents now or waits for the user.
      let status: MemoryStatus = 'active';
      let reviewReason: string | undefined;
      if (input.kind === 'rule' && trust !== 'you') {
        status = 'review';
        reviewReason = 'Only your own instructions become rules without review.';
      } else if (trust !== 'you') {
        reviewReason = needsReview(`${title}\n${body}`, trust);
        if (reviewReason) status = 'review';
      }
      if (status === 'review') notes.push('It waits for the user to approve it in Settings → Memory, and is not given to agents until then.');

      // The same memory already saved: return it.
      const hash = contentHash(input.kind, title, body);
      const dup = this.db.get<Row>(
        "SELECT * FROM memories WHERE hash = ? AND kind = ? AND scope = ? AND ifnull(project_id, '') = ifnull(?, '') AND status IN ('active','review') ORDER BY n LIMIT 1",
        hash, input.kind, scope, projectId,
      );
      if (dup) return { memory: this.toMemory(dup), outcome: 'duplicate', similar: [], notes: ['This memory was already saved.'] };

      // Replacing an older memory: it must be one this project can see, and the user's own rules are only theirs to change.
      let old: Row | undefined;
      if (input.replaces) {
        old = this.visibleRow(input.replaces, input.projectId);
        if (old.status !== 'active' && old.status !== 'review') throw new MemoryError(`Memory ${old.id} is no longer in use, so there is nothing to replace.`);
        if (old.trust === 'you' && trust !== 'you') throw new MemoryError(`Memory ${old.id} is the user's own; only they can change it. Save yours as a new memory, or ask them.`, 'not-allowed');
      }

      const batch = newId('b-', 6);
      const id = this.insert({
        kind: input.kind, scope, projectId, originProjectId: input.projectId, title, body, quote, status, reviewReason, trust,
        sessionId: input.sessionId, seq: input.seq, about: input.about ?? [],
      });
      this.log(batch, id, actor, 'create', undefined, input.sessionId, old ? `Replaces ${old.id}` : undefined);
      if (old && status === 'active') {
        const before = this.snapshot(old.id);
        this.apply(old.id, { status: 'replaced', replacedBy: id, validTo: this.iso() });
        this.log(batch, old.id, actor, 'replace', before, input.sessionId, `Replaced by ${id}`);
      } else if (old) {
        notes.push(`${old.id} stays in use until the user approves this one.`);
      }

      const memory = this.get(id)!;
      return { memory, outcome: old && status === 'active' ? 'updated' : 'saved', similar: this.similar(memory, input.projectId), notes };
    });
  }

  /** Up to five memories close to this one, for the agent to update instead of duplicating. */
  private similar(m: Memory, projectId: string | undefined): RememberResult['similar'] {
    const q = ftsQuery(`${m.title} ${m.body}`, 24);
    if (!q) return [];
    return this.db.all<Row>(
      `SELECT m.* FROM memories_fts JOIN memories m ON m.n = memories_fts.rowid
        WHERE memories_fts MATCH ? AND m.id != ? AND m.status IN ('active','review') AND m.kind != 'episode'
          AND (m.scope = 'all' OR m.project_id = ?)
        ORDER BY bm25(memories_fts, 4.0, 1.0, 2.0) LIMIT 5`,
      q, m.id, projectId ?? null,
    ).map((r) => ({ id: r.id, title: r.title, kind: r.kind, scope: r.scope }));
  }

  /**
   * Closes a memory. The agent may forget facts and episodes its project can see, never the user's own rules; the
   * user may forget anything. It stays in the history, can be undone, and is deleted for good after 30 days.
   */
  forget(id: string, by: { actor: MemoryActor; projectId?: string; sessionId?: string; why?: string }): Memory {
    return this.db.tx(() => {
      const r = by.actor === 'you' ? this.row(id) : this.visibleRow(id, by.projectId);
      if (!r) throw new MemoryError(`No memory ${id}.`, 'not-found');
      if (by.actor === 'agent' && r.trust === 'you') throw new MemoryError(`Memory ${id} is the user's own; only they can remove it. Tell them why you think it is wrong.`, 'not-allowed');
      if (r.status === 'forgotten') return this.toMemory(r);
      const before = this.snapshot(id);
      this.apply(id, { status: 'forgotten', validTo: this.iso() });
      this.log(newId('b-', 6), id, by.actor, 'forget', before, by.sessionId, by.why ? oneLine(this.clean(by.why), 300) : undefined);
      return this.get(id)!;
    });
  }

  /**
   * Searches the memories and the past sessions an agent on `projectId` may see, best first. Each memory returned
   * counts as used. At most `limit` memories and `maxChars` characters in all.
   */
  recall(query: string, o: { projectId: string; sessionId?: string; limit?: number; maxChars?: number; kind?: MemoryKind }): RecallResult {
    const limit = Math.min(Math.max(o.limit ?? 8, 1), 20);
    const maxChars = o.maxChars ?? 3_000;
    const q = ftsQuery(query);
    if (!q) return { memories: [], sessions: [] };
    const now = this.now().getTime();
    const rows = this.db.all<Row & { score: number }>(
      `SELECT m.*, bm25(memories_fts, 4.0, 1.0, 2.0) AS score FROM memories_fts JOIN memories m ON m.n = memories_fts.rowid
        WHERE memories_fts MATCH ? AND m.status = 'active' AND (m.scope = 'all' OR m.project_id = ?) ${o.kind ? 'AND m.kind = ?' : ''}
        ORDER BY score LIMIT 60`,
      q, o.projectId, ...(o.kind ? [o.kind] : []),
    );
    const scored: MemoryHit[] = rows.map((r) => {
      let s = -r.score;
      if (r.trust === 'you') s *= 1.5;
      if (r.kind === 'rule') s *= 1.3;
      if (r.kind === 'episode') s *= 0.9;
      if (r.scope === 'project') s *= 1.25;
      if (r.pinned) s *= 1.5;
      const ageDays = Math.max(0, (now - Date.parse(r.updated_at)) / DAY);
      s *= 1 + 0.3 * Math.exp(-ageDays / 30);
      s *= 1 + 0.1 * Math.log2(1 + r.use_count);
      return { memory: this.toMemory(r), score: Math.round(s * 1000) / 1000 };
    }).sort((a, b) => b.score - a.score);

    const memories: MemoryHit[] = [];
    let chars = 0;
    for (const hit of scored) {
      if (memories.length >= limit) break;
      const size = hit.memory.title.length + hit.memory.body.length + 40;
      if (chars + size > maxChars) {
        const room = maxChars - chars - hit.memory.title.length - 40;
        if (room < 120) break;
        hit.memory = { ...hit.memory, body: cut(hit.memory.body, room) };
      }
      memories.push(hit);
      chars += hit.memory.title.length + hit.memory.body.length + 40;
    }
    const sessions = this.searchSessions(query, o.projectId, { exclude: o.sessionId, limit: 5, maxChars: Math.max(600, maxChars - chars) });

    const at = this.iso();
    this.db.tx(() => {
      for (const h of memories) this.db.run('UPDATE memories SET use_count = use_count + 1, last_used_at = ? WHERE id = ?', at, h.memory.id);
      this.db.run(
        "INSERT INTO injections (session_id, project_id, at, kind, chars, hits, memory_ids) VALUES (?,?,?,'recall',?,?,?)",
        o.sessionId, o.projectId, at, chars + sessions.reduce((n, s) => n + s.snippet.length, 0), memories.length + sessions.length, JSON.stringify(memories.map((h) => h.memory.id)),
      );
    });
    return { memories, sessions };
  }

  // ─── The user's actions in the Memory tab ─────────────────────────────────

  /** Adds a rule or fact in the user's own words. */
  add(input: { kind: 'rule' | 'fact'; scope: MemoryScope; projectId?: string; title: string; body: string; about?: string[] }): Memory {
    return this.remember({ ...input, from: 'user' }, 'you').memory;
  }

  /** Edits text, kind or pin. Editing a memory makes it the user's own. */
  edit(id: string, change: { title?: string; body?: string; kind?: 'rule' | 'fact'; pinned?: boolean; about?: string[] }): Memory {
    return this.db.tx(() => {
      const r = this.row(id);
      if (!r) throw new MemoryError(`No memory ${id}.`, 'not-found');
      if (change.kind && r.kind === 'episode') throw new MemoryError('A session note stays a session note.');
      const s: Partial<Snapshot> = {};
      if (change.title !== undefined) {
        const t = oneLine(this.clean(change.title), LIMITS.title);
        if (!t) throw new MemoryError('The title is empty.');
        s.title = t;
      }
      if (change.body !== undefined) s.body = cut(this.clean(change.body), LIMITS.body) || s.title || r.title;
      if (change.kind) s.kind = change.kind;
      if (change.pinned !== undefined) s.pinned = change.pinned;
      if (change.about) s.about = change.about;
      const textChanged = s.title !== undefined || s.body !== undefined || s.kind !== undefined;
      const before = this.snapshot(id);
      this.apply(id, s, textChanged ? { trust: 'you' } : {});
      this.log(newId('b-', 6), id, 'you', change.pinned !== undefined && !textChanged ? (change.pinned ? 'pin' : 'unpin') : 'edit', before);
      return this.get(id)!;
    });
  }

  /** Moves a memory between "All projects" and one project. */
  move(id: string, scope: MemoryScope, projectId?: string): Memory {
    return this.db.tx(() => {
      const r = this.row(id);
      if (!r) throw new MemoryError(`No memory ${id}.`, 'not-found');
      if (r.kind === 'episode') throw new MemoryError('A session note belongs to its project.');
      if (scope === 'project' && !projectId) throw new MemoryError('Pick the project.');
      const before = this.snapshot(id);
      this.apply(id, { scope, projectId: scope === 'project' ? projectId : undefined });
      this.log(newId('b-', 6), id, 'you', 'move', before);
      return this.get(id)!;
    });
  }

  /** Lets a memory that waited for review reach agents. An approved rule is the user's own. */
  approve(id: string): Memory {
    return this.db.tx(() => {
      const r = this.row(id);
      if (!r) throw new MemoryError(`No memory ${id}.`, 'not-found');
      if (r.status !== 'review') return this.toMemory(r);
      const before = this.snapshot(id);
      const batch = newId('b-', 6);
      this.apply(id, { status: 'active', reviewReason: undefined }, r.kind === 'rule' ? { trust: 'you' } : {});
      this.log(batch, id, 'you', 'approve', before);
      // It was saved to replace another memory: that one closes now, in the same change (one undo puts both back).
      const created = this.db.get<{ note: string | null }>("SELECT note FROM memory_events WHERE memory_id = ? AND action = 'create' ORDER BY n LIMIT 1", id);
      const target = /^Replaces (m-[0-9a-f]+)$/.exec(created?.note ?? '')?.[1];
      const t = target ? this.row(target) : undefined;
      if (t && (t.status === 'active' || t.status === 'review')) {
        const tBefore = this.snapshot(t.id);
        this.apply(t.id, { status: 'replaced', replacedBy: id, validTo: this.iso() });
        this.log(batch, t.id, 'you', 'replace', tBefore, undefined, `Replaced by ${id}`);
      }
      return this.get(id)!;
    });
  }

  /** Puts back what the last change to this memory changed (and everything changed with it). */
  undo(id: string): Memory[] {
    return this.db.tx(() => {
      const last = this.db.get<{ batch: string }>(
        "SELECT batch FROM memory_events WHERE memory_id = ? AND undone_at IS NULL AND action != 'undo' ORDER BY n DESC LIMIT 1", id,
      );
      if (!last) throw new MemoryError('There is nothing to undo.', 'not-found');
      const events = this.db.all<{ n: number; memory_id: string; before: string | null }>(
        'SELECT n, memory_id, before FROM memory_events WHERE batch = ? AND undone_at IS NULL ORDER BY n DESC', last.batch,
      );
      const at = this.iso();
      const undoBatch = newId('b-', 6);
      const touched = new Set<string>();
      for (const e of events) {
        if (!this.row(e.memory_id)) continue;
        const before = this.snapshot(e.memory_id);
        if (e.before) this.apply(e.memory_id, JSON.parse(e.before) as Snapshot, {}, true);
        else this.apply(e.memory_id, { status: 'forgotten', validTo: at });
        this.db.run('UPDATE memory_events SET undone_at = ? WHERE n = ?', at, e.n);
        this.log(undoBatch, e.memory_id, 'you', 'undo', before);
        touched.add(e.memory_id);
      }
      return [...touched].map((m) => this.get(m)!).filter(Boolean);
    });
  }

  /** Every memory, for a backup the user keeps. */
  exportAll(): { version: 1; exportedAt: string; memories: Memory[] } {
    const rows = this.db.all<Row>('SELECT * FROM memories ORDER BY n');
    return { version: 1, exportedAt: this.iso(), memories: rows.map((r) => this.toMemory(r)) };
  }

  /**
   * Deletes for good (no undo): everything about one project (its memories, session notes, sessions' text and
   * history), or with no project, the whole memory.
   */
  forgetAll(projectId?: string): { memories: number; sessions: number } {
    const out = this.forgetRows(projectId);
    this.scrub();
    return out;
  }

  /**
   * Rewrites the search indexes without the deleted words and empties the write-ahead log, so text that was
   * forgotten for good leaves no copy in the memory files (with secure_delete, freed pages are zeroed).
   */
  private scrub(): void {
    this.db.exec("INSERT INTO memories_fts (memories_fts) VALUES ('optimize'); INSERT INTO session_text_fts (session_text_fts) VALUES ('optimize')");
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  private forgetRows(projectId?: string): { memories: number; sessions: number } {
    return this.db.tx(() => {
      if (!projectId) {
        const memories = this.db.get<{ c: number }>('SELECT count(*) AS c FROM memories')?.c ?? 0;
        const sessions = this.db.get<{ c: number }>('SELECT count(*) AS c FROM sessions')?.c ?? 0;
        for (const t of ['memory_entities', 'memories', 'entities', 'session_text', 'sessions', 'memory_events', 'injections', 'graph_layout']) this.db.exec(`DELETE FROM ${t}`);
        return { memories, sessions };
      }
      const ids = this.db.all<{ id: string }>("SELECT id FROM memories WHERE scope = 'project' AND project_id = ?", projectId).map((r) => r.id);
      for (const id of ids) {
        this.db.run('DELETE FROM memory_events WHERE memory_id = ?', id);
        this.db.run('DELETE FROM graph_layout WHERE node_id = ?', `m:${id}`);
      }
      const memories = this.db.run("DELETE FROM memories WHERE scope = 'project' AND project_id = ?", projectId).changes;
      const sessionIds = this.db.all<{ id: string }>('SELECT id FROM sessions WHERE project_id = ?', projectId).map((r) => r.id);
      for (const sid of sessionIds) {
        this.db.run('UPDATE memories SET source_session_id = NULL, source_seq = NULL WHERE source_session_id = ?', sid);
        this.db.run('UPDATE memory_events SET session_id = NULL WHERE session_id = ?', sid);
        this.db.run('DELETE FROM graph_layout WHERE node_id = ?', `s:${sid}`);
      }
      this.db.run('UPDATE memories SET origin_project_id = NULL WHERE origin_project_id = ?', projectId);
      this.db.run('DELETE FROM session_text WHERE project_id = ?', projectId);
      const sessions = this.db.run('DELETE FROM sessions WHERE project_id = ?', projectId).changes;
      this.db.run('DELETE FROM injections WHERE project_id = ?', projectId);
      this.db.run('DELETE FROM entities WHERE project_id = ?', projectId);
      this.db.run('DELETE FROM graph_layout WHERE node_id = ?', `p:${projectId}`);
      this.dropLooseEntities();
      return { memories, sessions };
    });
  }

  private dropLooseEntities(): void {
    this.db.run('DELETE FROM entities WHERE n NOT IN (SELECT entity_n FROM memory_entities)');
  }

  // ─── Sessions ─────────────────────────────────────────────────────────────

  getMeta(key: string): string | undefined {
    return this.db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', `x:${key}`)?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `x:${key}`, value);
  }

  /**
   * A session was deleted: its text leaves the index and its note goes. What it taught stays (the memories), without
   * the link to the session.
   */
  forgetSession(sessionId: string, projectId?: string): void {
    this.db.tx(() => {
      const notes = this.db.all<{ id: string }>("SELECT id FROM memories WHERE kind = 'episode' AND source_session_id = ?", sessionId);
      for (const { id } of notes) {
        this.db.run('DELETE FROM memory_events WHERE memory_id = ?', id);
        this.db.run('DELETE FROM memories WHERE id = ?', id);
      }
      this.db.run('UPDATE memories SET source_session_id = NULL, source_seq = NULL WHERE source_session_id = ?', sessionId);
      this.db.run('UPDATE memory_events SET session_id = NULL WHERE session_id = ?', sessionId);
      this.db.run('DELETE FROM session_text WHERE session_id = ?', sessionId);
      this.db.run(`DELETE FROM sessions WHERE id = ? ${projectId ? 'AND project_id = ?' : ''}`, sessionId, ...(projectId ? [projectId] : []));
      this.db.run('DELETE FROM injections WHERE session_id = ?', sessionId);
      this.db.run('DELETE FROM graph_layout WHERE node_id = ?', `s:${sessionId}`);
      this.dropLooseEntities();
    });
  }

  upsertSession(s: SessionInfo): void {
    this.db.run(
      `INSERT INTO sessions (id, project_id, title, mode, harness, model, status, conversation_id, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT (id) DO UPDATE SET title = excluded.title, mode = excluded.mode, harness = excluded.harness, model = excluded.model,
          status = excluded.status, conversation_id = excluded.conversation_id, updated_at = excluded.updated_at`,
      s.id, s.projectId, oneLine(s.title, 200) || 'Session', s.mode, s.harness, s.model, s.status, s.conversationId, s.createdAt, s.updatedAt,
    );
  }

  /** The last event already in the index (-1: none; a session's first event is 0). */
  indexedSeq(sessionId: string): number {
    return this.db.get<{ indexed_seq: number }>('SELECT indexed_seq FROM sessions WHERE id = ?', sessionId)?.indexed_seq ?? -1;
  }

  /** Adds a session's events to the search index. Events already indexed (by seq) are skipped, so it can run again. */
  indexEvents(session: SessionInfo, events: readonly StoredEvent[]): number {
    return this.db.tx(() => {
      if (!this.db.get('SELECT 1 FROM sessions WHERE id = ?', session.id)) this.upsertSession(session);
      let last = this.indexedSeq(session.id);
      let added = 0;
      const secrets = [...this.secrets()];
      for (const e of events) {
        if (e.seq <= last) continue;
        last = e.seq;
        const t = eventText(e);
        if (!t) continue;
        const text = clean(t.text, secrets).trim();
        if (!text) continue;
        this.db.run('INSERT INTO session_text (session_id, project_id, seq, ts, role, text) VALUES (?,?,?,?,?,?)', session.id, session.projectId, e.seq, e.ts, ROLE_OF[t.role], text);
        added++;
      }
      this.db.run('UPDATE sessions SET indexed_seq = ? WHERE id = ?', last, session.id);
      return added;
    });
  }

  /** Searches one project's past sessions: the best one or two passages from each, best sessions first. */
  searchSessions(query: string, projectId: string, o: { exclude?: string; limit?: number; maxChars?: number } = {}): SessionHit[] {
    const q = ftsQuery(query);
    if (!q) return [];
    const rows = this.db.all<{ session_id: string; seq: number; ts: string; role: 'you' | 'agent' | 'app'; snip: string; title: string; score: number }>(
      `SELECT st.session_id, st.seq, st.ts, st.role, s.title, bm25(session_text_fts) AS score,
          snippet(session_text_fts, 0, '', '', '…', 28) AS snip
        FROM session_text_fts JOIN session_text st ON st.n = session_text_fts.rowid JOIN sessions s ON s.id = st.session_id
        WHERE session_text_fts MATCH ? AND st.project_id = ? AND st.session_id != ifnull(?, '')
        ORDER BY score LIMIT 80`,
      q, projectId, o.exclude ?? null,
    );
    const perSession = new Map<string, number>();
    const hits: SessionHit[] = [];
    let chars = 0;
    const maxChars = o.maxChars ?? 2_000;
    const sessions = new Set<string>();
    for (const r of rows) {
      const n = perSession.get(r.session_id) ?? 0;
      if (n >= 2) continue;
      if (!sessions.has(r.session_id) && sessions.size >= (o.limit ?? 5)) continue;
      const snippet = oneLine(r.snip, 400);
      if (chars + snippet.length > maxChars) break;
      perSession.set(r.session_id, n + 1);
      sessions.add(r.session_id);
      hits.push({ sessionId: r.session_id, title: r.title, at: r.ts, seq: r.seq, role: r.role, snippet });
      chars += snippet.length;
    }
    return hits;
  }

  /** Saves (or refreshes) the session's episode: one per session, updated when it ends again after a carry on. */
  saveEpisode(session: SessionInfo, episode: Episode): Memory {
    return this.db.tx(() => {
      if (!this.db.get('SELECT 1 FROM sessions WHERE id = ?', session.id)) this.upsertSession(session);
      const title = oneLine(this.clean(episode.title), LIMITS.title);
      const body = cut(this.clean(episode.body), LIMITS.body);
      const existing = this.db.get<Row>(
        "SELECT * FROM memories WHERE kind = 'episode' AND source_session_id = ? AND status IN ('active','archived') ORDER BY n DESC LIMIT 1", session.id,
      );
      if (existing) {
        if (existing.title === title && existing.body === body) return this.toMemory(existing);
        const before = this.snapshot(existing.id);
        this.apply(existing.id, { title, body, status: 'active', validTo: undefined, about: episode.about });
        this.log(newId('b-', 6), existing.id, 'mobpilot', 'edit', before, session.id);
        return this.get(existing.id)!;
      }
      const id = this.insert({
        kind: 'episode', scope: 'project', projectId: session.projectId, originProjectId: session.projectId, title, body,
        status: 'active', trust: 'agent', sessionId: session.id, about: episode.about,
      });
      this.log(newId('b-', 6), id, 'mobpilot', 'create', undefined, session.id);
      return this.get(id)!;
    });
  }

  // ─── What sessions are given ──────────────────────────────────────────────

  /** Active memories that reach a project, by kind, for the opening brief. */
  forBrief(projectId: string): { globalRules: Memory[]; projectRules: Memory[]; facts: Memory[]; episodes: Memory[]; topics: string[] } {
    const rules = this.db.all<Row>(
      "SELECT * FROM memories WHERE status = 'active' AND kind = 'rule' AND (scope = 'all' OR project_id = ?) ORDER BY pinned DESC, trust = 'you' DESC, created_at",
      projectId,
    ).map((r) => this.toMemory(r));
    // Facts: pinned, the user's, then the most searched-for, then the newest. Being shown doesn't rank a fact up,
    // or the facts in every brief would stay there for ever.
    const facts = this.db.all<Row>(
      `SELECT * FROM memories WHERE status = 'active' AND kind = 'fact' AND (scope = 'all' OR project_id = ?)
        ORDER BY pinned DESC, trust = 'you' DESC, use_count DESC, updated_at DESC LIMIT 60`,
      projectId,
    ).map((r) => this.toMemory(r));
    const episodes = this.db.all<Row>(
      "SELECT * FROM memories WHERE status = 'active' AND kind = 'episode' AND project_id = ? ORDER BY updated_at DESC LIMIT 2", projectId,
    ).map((r) => this.toMemory(r));
    const topics = this.db.all<{ name: string }>(
      `SELECT e.name, count(*) AS c FROM entities e JOIN memory_entities me ON me.entity_n = e.n JOIN memories m ON m.n = me.memory_n
        WHERE m.status = 'active' AND (m.scope = 'all' OR m.project_id = ?) GROUP BY e.n ORDER BY c DESC, e.name LIMIT 40`,
      projectId,
    ).map((r) => r.name);
    return {
      globalRules: rules.filter((m) => m.scope === 'all'),
      projectRules: rules.filter((m) => m.scope === 'project'),
      facts, episodes, topics,
    };
  }

  /** Records what memory gave a session, so "Memory updates" later sends only what changed, and the tab can count it. */
  noteGiven(o: { sessionId?: string; projectId: string; kind: 'brief' | 'updates'; chars: number; memoryIds: readonly string[] }): void {
    const at = this.iso();
    this.db.tx(() => {
      for (const id of o.memoryIds) this.db.run('UPDATE memories SET shown_count = shown_count + 1, last_shown_at = ? WHERE id = ?', at, id);
      this.db.run(
        'INSERT INTO injections (session_id, project_id, at, kind, chars, hits, memory_ids) VALUES (?,?,?,?,?,?,?)',
        o.sessionId, o.projectId, at, o.kind, o.chars, o.memoryIds.length, JSON.stringify(o.memoryIds),
      );
      if (o.sessionId) this.db.run('UPDATE sessions SET memory_at = ? WHERE id = ?', at, o.sessionId);
    });
  }

  /** When memory last gave this session anything. */
  givenAt(sessionId: string): string | undefined {
    return this.db.get<{ memory_at: string | null }>('SELECT memory_at FROM sessions WHERE id = ?', sessionId)?.memory_at ?? undefined;
  }

  /** Rules and facts that reach a project and changed after `since`: new or edited ones, and ones no longer in effect. */
  changedSince(projectId: string, since: string, sessionId?: string): { current: Memory[]; closed: Memory[] } {
    // What the session saved itself and nobody changed since, it already knows.
    const rows = this.db.all<Row>(
      `SELECT * FROM memories WHERE kind != 'episode' AND (scope = 'all' OR project_id = ?) AND updated_at > ?
        AND status IN ('active','replaced','archived','forgotten')
        AND NOT (ifnull(source_session_id, '') = ifnull(?, '-') AND updated_at = created_at)
        ORDER BY kind = 'rule' DESC, updated_at`,
      projectId, since, sessionId ?? null,
    ).map((r) => this.toMemory(r));
    // A memory closed after the session got it: worth saying it no longer applies. Created and closed since: nothing to say.
    const closed = rows.filter((m) => m.status !== 'active' && m.createdAt <= since);
    return { current: rows.filter((m) => m.status === 'active'), closed };
  }

  // ─── Housekeeping ─────────────────────────────────────────────────────────

  /** Daily, without any model call: merge exact duplicates, archive what went unused, purge forgotten, suggest shared rules. */
  tidy(): TidyReport {
    return this.db.tx(() => {
      const batch = newId('b-', 6);
      const report: TidyReport = { merged: 0, archived: 0, purged: 0, suggestions: [] };

      // Forgotten a month ago: deleted for good, history and all.
      const purgeBefore = this.iso(-PURGE_FORGOTTEN_DAYS * DAY);
      for (const { id } of this.db.all<{ id: string }>("SELECT id FROM memories WHERE status = 'forgotten' AND ifnull(valid_to, updated_at) < ?", purgeBefore)) {
        this.db.run('DELETE FROM memory_events WHERE memory_id = ?', id);
        this.db.run('DELETE FROM graph_layout WHERE node_id = ?', `m:${id}`);
        this.db.run('UPDATE memories SET replaced_by = NULL WHERE replaced_by = ?', id);
        report.purged += this.db.run('DELETE FROM memories WHERE id = ?', id).changes;
      }

      // The same memory saved twice: keep the user's (or the oldest), close the others into it.
      const groups = this.db.all<{ hash: string; kind: string; scope: string; p: string }>(
        "SELECT hash, kind, scope, ifnull(project_id, '') AS p FROM memories WHERE status = 'active' GROUP BY hash, kind, scope, p HAVING count(*) > 1",
      );
      for (const g of groups) {
        const rows = this.db.all<Row>(
          `SELECT * FROM memories WHERE status = 'active' AND hash = ? AND kind = ? AND scope = ? AND ifnull(project_id, '') = ?
            ORDER BY CASE trust WHEN 'you' THEN 0 WHEN 'agent' THEN 1 ELSE 2 END, pinned DESC, created_at`,
          g.hash, g.kind, g.scope, g.p,
        );
        const [keep, ...rest] = rows;
        if (!keep) continue;
        for (const r of rest) {
          const before = this.snapshot(r.id);
          this.apply(r.id, { status: 'replaced', replacedBy: keep.id, validTo: this.iso() });
          this.db.run('UPDATE memories SET use_count = use_count + ? WHERE id = ?', r.use_count, keep.id);
          this.log(batch, r.id, 'mobpilot', 'merge', before, undefined, `Same as ${keep.id}`);
          report.merged++;
        }
      }

      // Agent-learned facts nobody searched for in two months; session notes after six. The user's never expire.
      const factCutoff = this.iso(-ARCHIVE_FACTS_DAYS * DAY);
      const episodeCutoff = this.iso(-ARCHIVE_EPISODES_DAYS * DAY);
      const stale = this.db.all<{ id: string }>(
        `SELECT id FROM memories WHERE status = 'active' AND pinned = 0 AND (
           (kind = 'fact' AND trust != 'you' AND max(created_at, updated_at, ifnull(last_used_at, '')) < ?)
           OR (kind = 'episode' AND updated_at < ?))`,
        factCutoff, episodeCutoff,
      );
      for (const { id } of stale) {
        const before = this.snapshot(id);
        this.apply(id, { status: 'archived', validTo: this.iso() });
        this.log(batch, id, 'mobpilot', 'archive', before, undefined, 'Unused for a long time');
        report.archived++;
      }

      report.suggestions = this.sharedRules();
      this.dropLooseEntities();
      return report;
    });
  }

  /** The user's rules that say the same thing in two or more projects: "Use for all projects?". Changes nothing. */
  sharedRules(): TidyReport['suggestions'] {
    const rules = this.db.all<Row>("SELECT * FROM memories WHERE status = 'active' AND kind = 'rule' AND scope = 'project' AND trust = 'you' ORDER BY n");
    const words = rules.map((r) => contentWords(`${r.title} ${r.body}`));
    const groupOf = rules.map((_, i) => i);
    const find = (i: number): number => (groupOf[i] === i ? i : (groupOf[i] = find(groupOf[i]!)));
    for (let i = 0; i < rules.length; i++) {
      for (let j = i + 1; j < rules.length; j++) {
        if (rules[i]!.project_id !== rules[j]!.project_id && jaccard(words[i]!, words[j]!) >= 0.7) groupOf[find(j)] = find(i);
      }
    }
    const byGroup = new Map<number, Row[]>();
    rules.forEach((r, i) => byGroup.set(find(i), [...(byGroup.get(find(i)) ?? []), r]));
    const out: TidyReport['suggestions'] = [];
    for (const g of byGroup.values()) {
      const projects = [...new Set(g.map((r) => r.project_id!))];
      if (projects.length >= 2) out.push({ ids: g.map((r) => r.id), projects, title: g[0]!.title });
    }
    return out;
  }

  /** "Use for all projects": the first of these rules applies everywhere, the others close into it. One undo. */
  share(ids: readonly string[]): Memory {
    return this.db.tx(() => {
      const rows = ids.map((id) => this.row(id)).filter((r): r is Row => !!r && (r.status === 'active' || r.status === 'review'));
      const [keep, ...rest] = rows;
      if (!keep) throw new MemoryError('Those memories are no longer in use.', 'not-found');
      const batch = newId('b-', 6);
      const before = this.snapshot(keep.id);
      this.apply(keep.id, { scope: 'all', status: 'active', reviewReason: undefined });
      this.log(batch, keep.id, 'you', 'move', before, undefined, 'Used for all projects');
      for (const r of rest) {
        const b = this.snapshot(r.id);
        this.apply(r.id, { status: 'replaced', replacedBy: keep.id, validTo: this.iso() });
        this.log(batch, r.id, 'you', 'merge', b, undefined, `Now one rule for all projects: ${keep.id}`);
      }
      return this.get(keep.id)!;
    });
  }

  // ─── The graph and the numbers ────────────────────────────────────────────

  /** Projects, sessions, memories and what they are about, with saved positions. */
  graph(o: { projectNames?: Record<string, string>; projectId?: string; includeClosed?: boolean; maxSessions?: number; maxMemories?: number } = {}): MemoryGraph {
    const nodes = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];
    const statuses = o.includeClosed ? "('active','review','replaced','archived')" : "('active','review')";
    const maxMemories = o.maxMemories ?? 1_500;
    const maxSessions = o.maxSessions ?? 200;
    const memRows = this.db.all<Row>(
      `SELECT * FROM memories WHERE status IN ${statuses} ${o.projectId ? "AND (scope = 'all' OR project_id = ?)" : ''} ORDER BY updated_at DESC LIMIT ?`,
      ...(o.projectId ? [o.projectId] : []), maxMemories + 1,
    );
    const sessRows = this.db.all<{ id: string; project_id: string; title: string; status: string | null }>(
      `SELECT id, project_id, title, status FROM sessions ${o.projectId ? 'WHERE project_id = ?' : ''} ORDER BY updated_at DESC LIMIT ?`,
      ...(o.projectId ? [o.projectId] : []), maxSessions + 1,
    );
    const truncated = memRows.length > maxMemories || sessRows.length > maxSessions;
    const project = (id: string): string => {
      const key = `p:${id}`;
      if (!nodes.has(key)) nodes.set(key, { id: key, kind: 'project', label: o.projectNames?.[id] ?? id, projectId: id, weight: 1 });
      return key;
    };
    const all = (): string => {
      if (!nodes.has('all')) nodes.set('all', { id: 'all', kind: 'all', label: 'All projects', weight: 1 });
      return 'all';
    };
    for (const s of sessRows.slice(0, maxSessions)) {
      const key = `s:${s.id}`;
      nodes.set(key, { id: key, kind: 'session', label: s.title, status: s.status ?? undefined, projectId: s.project_id, ref: s.id, weight: 1 });
      edges.push({ source: key, target: project(s.project_id), kind: 'session' });
    }
    const memKeys = new Set<string>();
    for (const r of memRows.slice(0, maxMemories)) {
      const key = `m:${r.id}`;
      memKeys.add(key);
      nodes.set(key, { id: key, kind: r.kind, label: r.title, status: r.status, projectId: r.project_id ?? undefined, ref: r.id, weight: 1 + r.use_count });
      edges.push({ source: key, target: r.scope === 'all' ? all() : project(r.project_id!), kind: 'scope' });
      if (r.source_session_id && nodes.has(`s:${r.source_session_id}`)) edges.push({ source: key, target: `s:${r.source_session_id}`, kind: 'source' });
    }
    for (const r of memRows.slice(0, maxMemories)) {
      if (r.replaced_by && memKeys.has(`m:${r.replaced_by}`)) edges.push({ source: `m:${r.replaced_by}`, target: `m:${r.id}`, kind: 'replaces' });
    }
    const ents = this.db.all<{ memory_id: string; n: number; kind: string; name: string; project_id: string | null }>(
      `SELECT m.id AS memory_id, e.n, e.kind, e.name, e.project_id FROM memory_entities me
        JOIN memories m ON m.n = me.memory_n JOIN entities e ON e.n = me.entity_n WHERE m.status IN ${statuses}`,
    );
    for (const e of ents) {
      const mk = `m:${e.memory_id}`;
      if (!memKeys.has(mk)) continue;
      const key = `e:${e.n}`;
      const node = nodes.get(key);
      if (node) node.weight++;
      else nodes.set(key, { id: key, kind: 'entity', label: e.kind === 'topic' ? e.name : `${e.kind}: ${e.name}`, projectId: e.project_id ?? undefined, weight: 1 });
      edges.push({ source: mk, target: key, kind: 'about' });
    }
    if (nodes.has('all')) for (const n of [...nodes.values()]) if (n.kind === 'project') edges.push({ source: 'all', target: n.id, kind: 'scope' });

    const placed = this.db.all<{ node_id: string; x: number; y: number }>('SELECT node_id, x, y FROM graph_layout');
    for (const p of placed) {
      const n = nodes.get(p.node_id);
      if (n) { n.x = p.x; n.y = p.y; }
    }
    return { nodes: [...nodes.values()], edges, truncated };
  }

  saveLayout(positions: readonly { id: string; x: number; y: number }[]): void {
    const at = this.iso();
    this.db.tx(() => {
      for (const p of positions.slice(0, 10_000)) {
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || typeof p.id !== 'string' || p.id.length > 100) continue;
        this.db.run('INSERT INTO graph_layout (node_id, x, y, updated_at) VALUES (?,?,?,?) ON CONFLICT (node_id) DO UPDATE SET x = excluded.x, y = excluded.y, updated_at = excluded.updated_at', p.id, p.x, p.y, at);
      }
    });
  }

  stats(projectId?: string): MemoryStats {
    const p = projectId ? "AND (scope = 'all' OR project_id = ?)" : '';
    const args = projectId ? [projectId] : [];
    const count = (cond: string): number => this.db.get<{ c: number }>(`SELECT count(*) AS c FROM memories WHERE ${cond} ${p}`, ...args)?.c ?? 0;
    const briefs = this.db.all<{ chars: number }>(
      `SELECT chars FROM injections WHERE kind = 'brief' ${projectId ? 'AND project_id = ?' : ''} ORDER BY n DESC LIMIT 100`, ...args,
    );
    const recalls = this.db.get<{ c: number; hit: number }>(
      `SELECT count(*) AS c, sum(hits > 0) AS hit FROM injections WHERE kind = 'recall' ${projectId ? 'AND project_id = ?' : ''}`, ...args,
    );
    const avg = briefs.length ? Math.round(briefs.reduce((n, b) => n + b.chars, 0) / briefs.length) : 0;
    return {
      memories: count("status = 'active'"),
      rules: count("status = 'active' AND kind = 'rule'"),
      facts: count("status = 'active' AND kind = 'fact'"),
      episodes: count("status = 'active' AND kind = 'episode'"),
      review: count("status = 'review'"),
      sessions: this.db.get<{ c: number }>(`SELECT count(*) AS c FROM sessions ${projectId ? 'WHERE project_id = ?' : ''}`, ...args)?.c ?? 0,
      avgBriefChars: avg,
      avgBriefTokens: Math.ceil(avg / 3),
      briefs: this.db.get<{ c: number }>(`SELECT count(*) AS c FROM injections WHERE kind = 'brief' ${projectId ? 'AND project_id = ?' : ''}`, ...args)?.c ?? 0,
      recalls: recalls?.c ?? 0,
      recallHitRate: recalls?.c ? Math.round(((recalls.hit ?? 0) / recalls.c) * 100) / 100 : 0,
    };
  }
}
