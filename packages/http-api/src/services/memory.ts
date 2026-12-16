import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  MemoryStore, buildBrief, buildEpisode, buildUpdates, type Episode, type SessionInfo,
} from '@mobpilot/memory';
import { HARNESS_NAME, agentModelLabel, isWorkingStatus, type Session, type StoredEvent } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';
import { sessionWork } from './handover';
import type { AgentMemory } from './agents';

/** Events are indexed in small batches, this long after they arrive. */
const FLUSH_MS = 400;
/** A session's note is written this long after its agent stops working (a turn ends, it is stopped). */
const EPISODE_MS = 20_000;
/** Older sessions are indexed once, this long after MobPilot starts, one session at a time. */
const BACKFILL_AFTER_MS = 60_000;
const TIDY_EVERY_MS = 24 * 3_600_000;

export interface MemoryServiceOptions {
  /** Values that must never be stored (MobPilot's own token, the keys kept in Settings). */
  secrets: () => Iterable<string>;
  /** Off in Settings → Memory: nothing is stored or given to agents. */
  enabled: () => boolean;
  log?: (message: string, err?: unknown) => void;
  now?: () => Date;
  /** Tests turn the background jobs (old sessions, daily tidy) off. */
  background?: boolean;
}

export interface MemoryStatus {
  on: boolean;
  /** Why it is off: turned off in Settings, or this computer can't run it. */
  reason?: string;
  file: string;
}

const info = (s: Session): SessionInfo => ({
  id: s.id, projectId: s.projectId, title: s.title, mode: s.mode, harness: s.harness ?? 'claude', model: s.model, status: s.status,
  conversationId: s.claudeSessionId, createdAt: s.createdAt, updatedAt: s.updatedAt,
});

/**
 * MobPilot's memory, in the local API: the SQLite file, the search index of every session, the opening brief and
 * "Memory updates" for agents, the session notes, and the background jobs. Every call is short and synchronous on
 * the database; anything that reads session logs runs later, one session at a time. A memory that can't open
 * leaves agents running exactly as before.
 */
export class MemoryService implements AgentMemory {
  private db?: MemoryStore;
  private broken?: string;
  private readonly pending = new Map<string, { projectId: string; events: StoredEvent[] }>();
  private flushTimer?: NodeJS.Timeout;
  private readonly episodeTimers = new Map<string, NodeJS.Timeout>();
  private readonly timers: NodeJS.Timeout[] = [];
  private closed = false;

  constructor(private readonly store: Store, readonly file: string, private readonly o: MemoryServiceOptions) {}

  /** Opens the file (a self-test runs: SQLite with full-text search). Never throws: a failure turns memory off. */
  open(): this {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      this.db = MemoryStore.open(this.file, { secrets: this.o.secrets, ...(this.o.now ? { now: this.o.now } : {}) });
    } catch (e) {
      this.broken = `Memory could not start on this computer: ${(e as Error).message}`;
      this.o.log?.('memory: could not open', e);
      return this;
    }
    if (this.o.background !== false) {
      const t1 = setTimeout(() => { void this.backfill().then(() => this.tidy()); }, BACKFILL_AFTER_MS);
      const t2 = setInterval(() => this.tidy(), TIDY_EVERY_MS);
      t1.unref(); t2.unref();
      this.timers.push(t1, t2);
    }
    return this;
  }

  status(): MemoryStatus {
    if (this.broken) return { on: false, reason: this.broken, file: this.file };
    if (!this.o.enabled()) return { on: false, reason: 'Memory is turned off in Settings → Memory.', file: this.file };
    return { on: true, file: this.file };
  }

  /** The store, while memory is on; undefined when it is off. */
  get live(): MemoryStore | undefined {
    return this.db && !this.closed && this.o.enabled() ? this.db : undefined;
  }

  /** The store for the Memory tab: reading and forgetting work even while memory is turned off for agents. */
  get any(): MemoryStore | undefined {
    return this.closed ? undefined : this.db;
  }

  private guard<T>(what: string, fallback: T, fn: (db: MemoryStore) => T): T {
    const db = this.live;
    if (!db) return fallback;
    try {
      return fn(db);
    } catch (e) {
      this.o.log?.(`memory: ${what} failed`, e);
      return fallback;
    }
  }

  // ─── AgentMemory: what the agent manager tells and asks ───────────────────

  onEvent(session: Pick<Session, 'id' | 'projectId'>, ev: StoredEvent): void {
    if (!this.live) return;
    const p = this.pending.get(session.id) ?? { projectId: session.projectId, events: [] };
    p.events.push(ev);
    this.pending.set(session.id, p);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => { this.flushTimer = undefined; void this.flush(); }, FLUSH_MS);
      this.flushTimer.unref();
    }
  }

  /** Indexes the events waiting (of one session, or all). The `remember` tool flushes first, to check quotes. */
  async flush(sessionId?: string): Promise<void> {
    const ids = sessionId ? [sessionId] : [...this.pending.keys()];
    for (const id of ids) {
      const p = this.pending.get(id);
      if (!p) continue;
      this.pending.delete(id);
      const s = await this.store.sessions.find(p.projectId, id).catch(() => undefined);
      if (!s) continue;
      this.guard('indexing', 0, (db) => {
        db.upsertSession(info(s));
        return db.indexEvents(info(s), p.events);
      });
    }
  }

  brief(session: Session): string {
    return this.guard('the opening brief', '', (db) => {
      db.upsertSession(info(session));
      const b = buildBrief(db, session.projectId);
      db.noteGiven({ sessionId: session.id, projectId: session.projectId, kind: 'brief', chars: b.chars, memoryIds: b.memoryIds });
      return b.text;
    });
  }

  updates(session: Session): string {
    return this.guard('memory updates', '', (db) => {
      const u = buildUpdates(db, session.projectId, session.id);
      if (u.text) db.noteGiven({ sessionId: session.id, projectId: session.projectId, kind: 'updates', chars: u.chars, memoryIds: u.memoryIds });
      return u.text;
    });
  }

  /** The session's agent stopped working: its note is written a little later, unless it starts working again. */
  ended(session: Session): void {
    if (!this.live) return;
    clearTimeout(this.episodeTimers.get(session.id));
    const t = setTimeout(() => {
      this.episodeTimers.delete(session.id);
      void this.writeEpisode(session.projectId, session.id);
    }, EPISODE_MS);
    t.unref();
    this.episodeTimers.set(session.id, t);
  }

  /** Writes (or refreshes) a session's note now. */
  async writeEpisode(projectId: string, sessionId: string): Promise<void> {
    if (!this.live) return;
    try {
      await this.flush(sessionId);
      const s = await this.store.sessions.find(projectId, sessionId);
      if (!s || isWorkingStatus(s.status)) return;
      const [events, work] = await Promise.all([this.store.readEvents(projectId, sessionId), sessionWork(this.store, projectId, sessionId)]);
      // A session the user never got going (no reply, nothing saved) leaves no note.
      if (!events.some((e) => e.kind === 'text' || e.kind === 'tool_use')) return;
      const episode: Episode = buildEpisode({
        title: s.title, status: s.status, createdAt: s.createdAt, updatedAt: s.updatedAt, events, work, secrets: this.o.secrets(),
        ranOn: s.harness || s.model ? `${s.model ? agentModelLabel(s.model, s.harness ?? 'claude') : 'the default model'} on ${HARNESS_NAME[s.harness ?? 'claude']}` : undefined,
      });
      this.guard('the session note', undefined, (db) => { db.saveEpisode(info(s), episode); });
    } catch (e) {
      this.o.log?.('memory: session note failed', e);
    }
  }

  // ─── Background jobs ──────────────────────────────────────────────────────

  /**
   * Indexes, once, the sessions from before memory existed (or while it was off), one at a time with pauses, so the
   * window never stalls. Sessions already indexed to their last event are skipped by the index itself.
   */
  async backfill(): Promise<number> {
    if (!this.live || this.live.getMeta('backfilled')) return 0;
    let done = 0;
    const projects = await this.store.listProjects().catch(() => []);
    for (const p of projects) {
      const sessions = await this.store.sessions.list(p.id).catch(() => [] as Session[]);
      for (const s of sessions) {
        if (!this.live || this.closed) return done;
        // Live sessions are indexed as they go.
        if (isWorkingStatus(s.status)) continue;
        const events = await this.store.readEvents(p.id, s.id).catch(() => [] as StoredEvent[]);
        if ((events.at(-1)?.seq ?? -1) <= this.live.indexedSeq(s.id)) continue;
        this.guard('indexing an older session', 0, (d) => { d.upsertSession(info(s)); return d.indexEvents(info(s), events); });
        done++;
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    this.guard('backfill', undefined, (d) => d.setMeta('backfilled', (this.o.now?.() ?? new Date()).toISOString()));
    return done;
  }

  tidy(): void {
    this.guard('tidy', undefined, (db) => { db.tidy(); });
  }

  /** The session was deleted: its text leaves the index (its memories stay, without the link). */
  sessionDeleted(projectId: string, sessionId: string): void {
    this.pending.delete(sessionId);
    clearTimeout(this.episodeTimers.get(sessionId));
    this.guard('forgetting a session', undefined, (db) => db.forgetSession(sessionId, projectId));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    clearTimeout(this.flushTimer);
    await this.flush().catch(() => undefined);
    for (const t of this.timers) clearTimeout(t);
    for (const t of this.episodeTimers.values()) clearTimeout(t);
    this.closed = true;
    try { this.db?.close(); } catch { /* already closed */ }
  }
}
