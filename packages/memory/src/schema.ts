import type { MemoryDb } from './db';

/**
 * Numbered migrations. Each runs once, in order, in one transaction; the version reached is kept in `meta`.
 * Never edit a migration that has shipped: add the next one.
 */
const MIGRATIONS: ((db: MemoryDb) => void)[] = [
  // 1: the first schema.
  (db) => db.exec(`
    CREATE TABLE memories (
      n INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('rule','fact','episode')),
      scope TEXT NOT NULL CHECK (scope IN ('all','project')),
      project_id TEXT,
      origin_project_id TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '',
      quote TEXT,
      status TEXT NOT NULL CHECK (status IN ('active','review','replaced','archived','forgotten')),
      review_reason TEXT,
      trust TEXT NOT NULL CHECK (trust IN ('you','agent','app')),
      source_session_id TEXT,
      source_seq INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      replaced_by TEXT,
      valid_to TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      use_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      shown_count INTEGER NOT NULL DEFAULT 0,
      last_shown_at TEXT,
      hash TEXT NOT NULL,
      CHECK ((scope = 'project') = (project_id IS NOT NULL))
    );
    CREATE INDEX memories_visible ON memories (status, scope, project_id);
    CREATE INDEX memories_source ON memories (source_session_id);
    CREATE INDEX memories_hash ON memories (hash);

    CREATE VIRTUAL TABLE memories_fts USING fts5 (
      title, body, tags, content = 'memories', content_rowid = 'n', tokenize = 'porter unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts (rowid, title, body, tags) VALUES (new.n, new.title, new.body, new.tags);
    END;
    CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
      INSERT INTO memories_fts (memories_fts, rowid, title, body, tags) VALUES ('delete', old.n, old.title, old.body, old.tags);
    END;
    CREATE TRIGGER memories_au AFTER UPDATE OF title, body, tags ON memories BEGIN
      INSERT INTO memories_fts (memories_fts, rowid, title, body, tags) VALUES ('delete', old.n, old.title, old.body, old.tags);
      INSERT INTO memories_fts (rowid, title, body, tags) VALUES (new.n, new.title, new.body, new.tags);
    END;

    -- What memories are about: screens, features, flows, test accounts (by name), bugs, test cases.
    -- project_id is NULL for things named by memories that apply to all projects.
    CREATE TABLE entities (
      n INTEGER PRIMARY KEY,
      project_id TEXT,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      key TEXT NOT NULL
    );
    CREATE UNIQUE INDEX entities_key ON entities (ifnull(project_id, ''), kind, key);
    CREATE TABLE memory_entities (
      memory_n INTEGER NOT NULL REFERENCES memories (n) ON DELETE CASCADE,
      entity_n INTEGER NOT NULL REFERENCES entities (n) ON DELETE CASCADE,
      PRIMARY KEY (memory_n, entity_n)
    );
    CREATE INDEX memory_entities_entity ON memory_entities (entity_n);

    -- One row per MobPilot session: for search, the graph and "Memory updates" on carry on.
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      mode TEXT,
      harness TEXT,
      model TEXT,
      status TEXT,
      conversation_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      -- The last event in the index; -1: none yet (a session's first event is 0).
      indexed_seq INTEGER NOT NULL DEFAULT -1,
      memory_at TEXT
    );
    CREATE INDEX sessions_project ON sessions (project_id, updated_at);

    -- Each session's searchable text, from MobPilot's own event log. role: you, agent, app.
    CREATE TABLE session_text (
      n INTEGER PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      ts TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('you','agent','app')),
      text TEXT NOT NULL
    );
    CREATE INDEX session_text_session ON session_text (session_id, seq);
    CREATE VIRTUAL TABLE session_text_fts USING fts5 (
      text, content = 'session_text', content_rowid = 'n', tokenize = 'porter unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER session_text_ai AFTER INSERT ON session_text BEGIN
      INSERT INTO session_text_fts (rowid, text) VALUES (new.n, new.text);
    END;
    CREATE TRIGGER session_text_ad AFTER DELETE ON session_text BEGIN
      INSERT INTO session_text_fts (session_text_fts, rowid, text) VALUES ('delete', old.n, old.text);
    END;

    -- Every change to a memory, so it can be shown and undone. Changes made together share a batch.
    CREATE TABLE memory_events (
      n INTEGER PRIMARY KEY,
      batch TEXT NOT NULL,
      memory_id TEXT NOT NULL,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      before TEXT,
      after TEXT,
      session_id TEXT,
      note TEXT,
      undone_at TEXT
    );
    CREATE INDEX memory_events_memory ON memory_events (memory_id, n);
    CREATE INDEX memory_events_batch ON memory_events (batch);

    -- What memory gave to which session, and its size: the token figures in the Memory tab.
    CREATE TABLE injections (
      n INTEGER PRIMARY KEY,
      session_id TEXT,
      project_id TEXT,
      at TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('brief','updates','recall')),
      chars INTEGER NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      memory_ids TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX injections_kind ON injections (kind, at);

    -- Saved node positions, so the graph opens where it was.
    CREATE TABLE graph_layout (
      node_id TEXT PRIMARY KEY,
      x REAL NOT NULL,
      y REAL NOT NULL,
      updated_at TEXT NOT NULL
    );
  `),
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function schemaVersion(db: MemoryDb): number {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
  return row ? Number(row.value) : 0;
}

/** Brings the database up to {@link SCHEMA_VERSION}. A file from a newer MobPilot is refused, not changed. */
export function migrate(db: MemoryDb): void {
  const from = schemaVersion(db);
  if (from > SCHEMA_VERSION) {
    throw new Error(`The memory file is from a newer MobPilot (version ${from}; this one knows ${SCHEMA_VERSION}).`);
  }
  for (let v = from; v < SCHEMA_VERSION; v++) {
    db.tx(() => {
      MIGRATIONS[v]!(db);
      db.run("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", String(v + 1));
    });
  }
}
