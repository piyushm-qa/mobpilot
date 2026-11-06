# MobPilot V2 — Database Design

Status: **proposed, awaiting approval** · Owner: platform · Related: [ARCHITECTURE_V2.md](ARCHITECTURE_V2.md), [TECHNICAL_GAP_ANALYSIS.md](TECHNICAL_GAP_ANALYSIS.md)

## 1. Where we are today

`@mobpilot/store` keeps one JSON file per entity under `<userData>/workspace/projects/<pid>/<collection>/<id>.json`
([store.ts](../packages/store/src/store.ts)), with session events in `sessions/<sid>.events.ndjson` and binaries
under `artifacts/files/` and `docs/files/`.

What works and is worth keeping:

- Atomic single-file writes (temp file + rename, [json-file.ts:5-10](../packages/store/src/json-file.ts)).
- Path-safe ids (`safeSegment`, [ids.ts:8-21](../packages/store/src/ids.ts)).
- Append-only NDJSON event log per agent session with replay by `seq`.
- No native modules, so packaging stays simple.

What blocks V2:

| Problem | Evidence |
|---|---|
| No relations. Links are free-text codes matched by regex (run test titles → `TC_[A-Z0-9]+_\d+`) | [runs.ts:15](../packages/http-api/src/services/runs.ts), `Script.covers`, `Bug.testCaseCode` |
| No Requirement, Module, Scenario, Approval, Attempt or Audit entities | [shared/index.ts](../packages/shared/src/index.ts) |
| Test case `status` is a single mutable field written by both the agent and run sync (last writer wins, no history) | [qa.ts:105-113](../packages/http-api/src/routes/qa.ts), [runs.ts:128-143](../packages/http-api/src/services/runs.ts) |
| Script versions overwrite file contents (version number increments, old code is lost) | [store.ts:274-287](../packages/store/src/store.ts) |
| Every list reads and parses every file in the directory; summary endpoints load 6–7 whole collections | [json-file.ts:22-37](../packages/store/src/json-file.ts), [projects.ts:73-90](../packages/http-api/src/routes/projects.ts) |
| No cross-entity transactions, no schema version, no migrations, no backup, no validation on read | [json-file.ts:12-19](../packages/store/src/json-file.ts) |
| Test case code allocation is list-then-put without a lock (duplicate codes under concurrency) | [qa.ts:81-93](../packages/http-api/src/routes/qa.ts) |
| Approvals exist only as chat events and are deleted with the session | [store.ts:202-206](../packages/store/src/store.ts) |
| Document paths stored as absolute paths (break if the workspace moves) | `ProjectDoc.path` |

## 2. Storage split (target)

| Data | Store | Why |
|---|---|---|
| Projects, documents (metadata), requirements, modules, scenarios, test cases, scripts + versions, executions, attempts, results, bugs, approvals, healing records, devices, locks, environments, test data, baselines, schedules, audit log | **SQLite** (`<workspace>/mobpilot.db`) | Relations, indexes, transactions, constraints |
| Agent event streams | **NDJSON** (unchanged) | Append-only, streamed, large; already works with `seq` replay |
| Screenshots, videos, logs, traces, HAR, PDF/HTML reports, uploaded documents | **Files** under `projects/<pid>/evidence/` and `docs/files/` | Binary, large; DB stores relative path + SHA-256 only |
| Build audits | SQLite row with a JSON `data` column | Large nested document, read whole, rarely queried by field |

No binary evidence is stored in SQLite.

## 3. Driver decision (needs approval)

The desktop app runs on **Electron 33.4.11 → embedded Node 20.18.3**. `node:sqlite` does not exist in Node 20
(verified: `require('node:sqlite')` fails under the bundled Electron). The project has a deliberate
"no native modules" rule.

| Option | Native? | Durability | Effort / risk |
|---|---|---|---|
| **A. Upgrade Electron to a release on Node ≥ 22.13 and use built-in `node:sqlite`** (recommended) | No | Real file DB, WAL, synchronous API | Electron major upgrade (33 → 37/38) must be regression-tested; `node:sqlite` is marked "release candidate/experimental" in Node 22 |
| B. `better-sqlite3` | **Yes** — breaks the no-native rule; needs `electron-rebuild` + per-OS prebuilds in CI | Excellent | Packaging work for Windows + Linux AppImage/deb |
| C. `sql.js` (WASM) | No | Whole DB held in memory and flushed to disk; a crash can lose writes since last flush | Low install risk, weaker durability, memory grows with history |

**Recommendation:** A, gated by a spike that proves `node:sqlite` loads in the packaged Electron on Windows and
Linux. All DB access goes through a small `Db` interface (`prepare/run/get/all/transaction`) so we can fall back
to B without touching repositories.

Tests run on system Node (24.x), which already has `node:sqlite`.

## 4. Connection settings

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;   -- WAL + NORMAL is crash-safe for committed transactions
```

Single writer: the Fastify process in the Electron main process owns the database. The MCP server and the
renderer never open it; they go through the HTTP API (this is already the architecture).

## 5. Schema

Conventions: `TEXT` ids keep today's format (`prefix_<base36>_<hex>`); timestamps are ISO-8601 UTC `TEXT`;
JSON columns are `TEXT` validated by Zod at the repository boundary; every project-owned table carries
`project_id` with `ON DELETE CASCADE` for isolation and cheap project deletion.

### 5.1 Core

```sql
CREATE TABLE schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  checksum    TEXT NOT NULL,
  applied_at  TEXT NOT NULL
);

CREATE TABLE projects (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  platform           TEXT NOT NULL CHECK (platform IN ('android','ios','web','api')),
  app_package        TEXT,              -- Android
  app_activity       TEXT,
  bundle_id          TEXT,              -- iOS
  start_url          TEXT,              -- web, or Android companion web panel
  api_base_url       TEXT,              -- API projects
  module_code        TEXT NOT NULL DEFAULT 'GEN',
  description        TEXT NOT NULL DEFAULT '',
  agent_instructions TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE documents (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('sow','prd','spec','test-plan','credentials','user-stories','other')),
  mime        TEXT NOT NULL,          -- detected from magic bytes, not client-supplied
  size        INTEGER NOT NULL,
  sha256      TEXT NOT NULL,
  rel_path    TEXT NOT NULL,          -- relative to project dir (fixes absolute-path bug)
  text_rel_path TEXT,
  added_at    TEXT NOT NULL
);
CREATE INDEX documents_project ON documents(project_id);
```

`env` moves from `projects` to the `environments` table (5.7); the old `Project.env` value is imported as the
project's default environment.

### 5.2 Requirements and coverage model

```sql
CREATE TABLE modules (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id   TEXT REFERENCES modules(id) ON DELETE CASCADE,   -- submodule
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  UNIQUE (project_id, code)
);

CREATE TABLE requirements (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  module_id     TEXT REFERENCES modules(id) ON DELETE SET NULL,
  code          TEXT NOT NULL,                       -- REQ_<MOD>_<NNN>
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  kind          TEXT NOT NULL CHECK (kind IN ('functional','non_functional')),
  priority      TEXT NOT NULL CHECK (priority IN ('Critical','High','Medium','Low')),
  acceptance    TEXT NOT NULL DEFAULT '[]',          -- JSON array of criteria
  source_doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  source_ref    TEXT,                                -- page / section / quote location
  status        TEXT NOT NULL CHECK (status IN ('draft','confirmed','ambiguous','out_of_scope')),
  ambiguity     TEXT,                                -- open question when status = ambiguous
  created_by    TEXT NOT NULL,                       -- 'user' | 'agent:<sessionId>'
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (project_id, code)
);

-- Which of the 17 testing categories apply to a module, with a reason when not.
CREATE TABLE module_categories (
  module_id   TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,   -- functional|positive|negative|validation|boundary|edge|ui_ux|visual|compatibility|
                               -- accessibility|security|performance|network|permission|content|stability|regression
  applicable  INTEGER NOT NULL CHECK (applicable IN (0,1)),
  reason      TEXT,            -- required when applicable = 0 (enforced in repository)
  decided_by  TEXT NOT NULL,
  decided_at  TEXT NOT NULL,
  PRIMARY KEY (module_id, category)
);

CREATE TABLE scenarios (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  module_id   TEXT REFERENCES modules(id) ON DELETE SET NULL,
  code        TEXT NOT NULL,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  UNIQUE (project_id, code)
);

CREATE TABLE test_cases (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code           TEXT NOT NULL,                        -- TC_<MOD>_<NNN>, allocated in a transaction
  scenario_id    TEXT REFERENCES scenarios(id) ON DELETE SET NULL,
  module_id      TEXT REFERENCES modules(id) ON DELETE SET NULL,
  module_label   TEXT NOT NULL DEFAULT '',             -- legacy free-text module, kept for back-compat
  submodule      TEXT,
  title          TEXT NOT NULL,
  type           TEXT NOT NULL,                        -- positive|negative|boundary|edge|… (existing `type`)
  category       TEXT,
  priority       TEXT NOT NULL CHECK (priority IN ('Critical','High','Medium','Low')),
  platform       TEXT,
  preconditions  TEXT NOT NULL DEFAULT '',
  test_data      TEXT,                                 -- free text (legacy)
  test_data_id   TEXT REFERENCES test_data_sets(id) ON DELETE SET NULL,
  steps          TEXT NOT NULL,                        -- JSON array
  expected       TEXT NOT NULL,
  design_status  TEXT NOT NULL CHECK (design_status IN ('draft','ready','approved','deprecated')),
  approval_id    TEXT REFERENCES approvals(id),
  session_id     TEXT,
  created_by     TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (project_id, code)
);
CREATE INDEX test_cases_module ON test_cases(project_id, module_id);

CREATE TABLE requirement_test_cases (
  requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  test_case_id   TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (requirement_id, test_case_id)
);
CREATE INDEX rtc_test_case ON requirement_test_cases(test_case_id);
```

**Execution status is no longer stored on the test case.** It is derived from the latest `test_results` row
(see 5.4). This is the main integrity fix: nothing, including the agent, can set "passed" without a result row
produced by an execution or by a recorded manual execution.

### 5.3 Scripts

```sql
CREATE TABLE scripts (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  framework       TEXT NOT NULL CHECK (framework IN ('appium-wdio','appium-xcuitest','playwright','api')),
  entry           TEXT NOT NULL,
  current_version INTEGER NOT NULL,
  session_id      TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE script_versions (
  script_id      TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  version        INTEGER NOT NULL,
  files          TEXT NOT NULL,       -- JSON {path: content}; ≤ 60 files × 400 KB (existing limit)
  sha256         TEXT NOT NULL,
  change_reason  TEXT,
  healing_id     TEXT REFERENCES healing_records(id),
  created_by     TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  PRIMARY KEY (script_id, version)
);

CREATE TABLE script_test_cases (            -- replaces Script.covers string array
  script_id    TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  test_case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (script_id, test_case_id)
);
```

### 5.4 Execution

```sql
CREATE TABLE executions (                   -- today's "Run"
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  script_id      TEXT NOT NULL REFERENCES scripts(id),
  script_version INTEGER NOT NULL,
  framework      TEXT NOT NULL,
  target_kind    TEXT NOT NULL CHECK (target_kind IN ('device','browser','api')),
  target_id      TEXT,                     -- device serial/UDID, browser name, or env id
  environment_id TEXT REFERENCES environments(id),
  trigger        TEXT NOT NULL CHECK (trigger IN ('user','agent','schedule','heal')),
  state          TEXT NOT NULL CHECK (state IN ('queued','running','completed','cancelled','interrupted','error')),
  timeout_ms     INTEGER NOT NULL,
  max_retries    INTEGER NOT NULL DEFAULT 0,
  queued_at TEXT NOT NULL, started_at TEXT, finished_at TEXT,
  worker_pid     INTEGER,                  -- for crash recovery
  error          TEXT,
  output_rel_path TEXT                     -- full console output on disk (today only last 30 KB is kept)
);
CREATE INDEX executions_project_time ON executions(project_id, queued_at DESC);
CREATE INDEX executions_state ON executions(state);

CREATE TABLE execution_attempts (
  id            TEXT PRIMARY KEY,
  execution_id  TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  attempt_no    INTEGER NOT NULL,
  started_at TEXT NOT NULL, finished_at TEXT,
  retry_reason  TEXT,
  UNIQUE (execution_id, attempt_no)
);

CREATE TABLE test_results (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id  TEXT REFERENCES executions(id) ON DELETE CASCADE,   -- NULL for manual results
  attempt_id    TEXT REFERENCES execution_attempts(id) ON DELETE CASCADE,
  test_case_id  TEXT REFERENCES test_cases(id) ON DELETE SET NULL,
  test_title    TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('PASS','FAIL','BLOCKED','ERROR','SKIPPED')),
  failure_class TEXT CHECK (failure_class IN ('locator','timing','flow_change','assertion','environment',
                                              'device','product_defect','framework')),
  actual        TEXT,
  comment       TEXT NOT NULL,              -- why it passed/failed/was blocked (required)
  error         TEXT,
  duration_ms   INTEGER,
  source        TEXT NOT NULL CHECK (source IN ('runner','manual')),
  recorded_by   TEXT NOT NULL,              -- 'runner' | 'user' | 'agent:<session>' (manual only)
  executed_at   TEXT NOT NULL
);
CREATE INDEX test_results_case_time ON test_results(test_case_id, executed_at DESC);
CREATE INDEX test_results_execution ON test_results(execution_id);
```

Rules enforced in the repository layer, with tests:

- Results are **insert-only**. A retry creates a new attempt and new rows; it never updates an earlier one.
- `NOT EXECUTED` is never stored. It is the absence of a result for a test case.
- `source = 'manual'` results from the agent must reference evidence (screenshot or log) and are labelled
  "manual (agent)" in every report.
- A test case's displayed status = the status of its latest result in the selected scope (latest execution,
  suite cycle or date range).

### 5.5 Evidence, bugs, healing, approvals

```sql
CREATE TABLE evidence (                      -- today's "Artifact"
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('screenshot','video','log','trace','har','report','diff')),
  rel_path     TEXT NOT NULL,
  mime         TEXT NOT NULL,
  size         INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  redacted     INTEGER NOT NULL DEFAULT 0,
  label        TEXT,
  test_result_id TEXT REFERENCES test_results(id) ON DELETE SET NULL,
  captured_at  TEXT NOT NULL
);

CREATE TABLE bugs (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code             TEXT NOT NULL,                     -- BUG_<MOD>_<NNN>
  module_id        TEXT REFERENCES modules(id) ON DELETE SET NULL,
  test_case_id     TEXT REFERENCES test_cases(id) ON DELETE SET NULL,
  test_result_id   TEXT REFERENCES test_results(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT, category TEXT,
  severity TEXT NOT NULL, priority TEXT, reproducibility TEXT,
  preconditions TEXT, test_data TEXT, steps TEXT NOT NULL, expected TEXT NOT NULL, actual TEXT NOT NULL,
  environment      TEXT NOT NULL,
  region           TEXT,                              -- JSON highlight region
  root_cause_hypothesis TEXT,                         -- labelled as hypothesis in reports
  status           TEXT NOT NULL CHECK (status IN ('open','filed','closed')),
  external_system TEXT, external_id TEXT, external_url TEXT,
  session_id TEXT, created_by TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (project_id, code)
);
CREATE TABLE bug_evidence (
  bug_id      TEXT NOT NULL REFERENCES bugs(id) ON DELETE CASCADE,
  evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
  PRIMARY KEY (bug_id, evidence_id)
);

CREATE TABLE approvals (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  session_id   TEXT,
  kind         TEXT NOT NULL CHECK (kind IN ('test_plan','locator_fix','wait_fix','flow_change','assertion_change',
                                             'production_run','destructive_action','bug_review','baseline')),
  subject_type TEXT, subject_id TEXT,
  body         TEXT NOT NULL,           -- markdown shown to the user (redacted)
  body_sha256  TEXT NOT NULL,           -- what exactly was approved
  requested_by TEXT NOT NULL,           -- 'agent:<session>/<role>' | 'user'
  decision     TEXT NOT NULL CHECK (decision IN ('pending','approved','changes_requested','rejected','expired')),
  decided_by   TEXT, decided_at TEXT, note TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX approvals_project ON approvals(project_id, created_at DESC);

CREATE TABLE healing_records (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id     TEXT NOT NULL REFERENCES executions(id),
  test_result_id   TEXT NOT NULL REFERENCES test_results(id),
  failure_class    TEXT NOT NULL,
  change_type      TEXT NOT NULL CHECK (change_type IN ('locator','wait','flow','assertion','none')),
  explanation      TEXT NOT NULL,
  script_id        TEXT NOT NULL REFERENCES scripts(id),
  from_version     INTEGER NOT NULL,
  to_version       INTEGER,
  diff             TEXT NOT NULL,
  approval_id      TEXT REFERENCES approvals(id),
  attempt_no       INTEGER NOT NULL,
  after_result_id  TEXT REFERENCES test_results(id),
  created_at       TEXT NOT NULL
);
```

Approvals are no longer deleted with the session. Deleting a session removes its event log only.

### 5.6 Agents, devices, locks

```sql
CREATE TABLE agent_sessions (           -- today's Session, plus role
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
  device_id TEXT, claude_session_id TEXT,
  events_rel_path TEXT NOT NULL,        -- NDJSON stays on disk
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE agent_tasks (               -- orchestrator task board
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                    -- requirement_analyst | test_planner | explorer | automation | execution |
                                         -- validator | bug_analyst | reporter
  title TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','running','blocked','done','failed','cancelled')),
  depends_on TEXT NOT NULL DEFAULT '[]',
  output_ref TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,                   -- adb serial | iOS UDID
  platform TEXT NOT NULL CHECK (platform IN ('android','ios')),
  host TEXT NOT NULL DEFAULT 'local',    -- 'local' | 'mac:<agentId>'
  kind TEXT NOT NULL CHECK (kind IN ('physical','emulator','simulator')),
  manufacturer TEXT, model TEXT, os_version TEXT, resolution TEXT,
  labels TEXT NOT NULL DEFAULT '[]',
  last_seen_at TEXT
);

CREATE TABLE resource_locks (
  resource_key TEXT PRIMARY KEY,         -- 'device:<id>' | 'browser:<projectId>' | 'testdata:<setId>'
  holder_kind  TEXT NOT NULL CHECK (holder_kind IN ('session','execution','user')),
  holder_id    TEXT NOT NULL,
  acquired_at  TEXT NOT NULL,
  heartbeat_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);
```

On startup every lock is released (single-process app) and every `executions.state = 'running'` row becomes
`interrupted` with an attempt-level note. This is the crash-recovery rule.

### 5.7 Environments, secrets, test data

```sql
CREATE TABLE environments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name IN ('Dev','QA','UAT','Staging','Prod')),
  base_url TEXT, api_base_url TEXT,
  variables TEXT NOT NULL DEFAULT '{}',   -- non-secret only
  is_production INTEGER NOT NULL DEFAULT 0,
  allow_destructive INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, name)
);

CREATE TABLE secrets (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,   -- NULL = global (Jira/ClickUp tokens)
  environment_id TEXT REFERENCES environments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ciphertext TEXT NOT NULL,              -- Electron safeStorage; never returned by the API
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (project_id, environment_id, name)
);

CREATE TABLE test_data_sets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  environment_id TEXT REFERENCES environments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('valid','invalid','boundary','account','generated')),
  data TEXT NOT NULL,                    -- JSON; secret fields hold {"$secret":"<name>"} references
  exclusive INTEGER NOT NULL DEFAULT 0,  -- must be leased (resource_locks 'testdata:<id>') before use
  cleanup TEXT,                          -- JSON description of cleanup steps
  UNIQUE (project_id, name)
);
```

### 5.8 Visual, suites, schedules, audit, notifications

```sql
CREATE TABLE visual_baselines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL,                     -- screen key + device/viewport profile
  evidence_id TEXT NOT NULL REFERENCES evidence(id),
  masks TEXT NOT NULL DEFAULT '[]',      -- dynamic regions to ignore
  threshold REAL NOT NULL DEFAULT 0.01,
  approval_id TEXT REFERENCES approvals(id),
  state TEXT NOT NULL CHECK (state IN ('candidate','approved','retired')),
  created_at TEXT NOT NULL
);
CREATE TABLE visual_comparisons (
  id TEXT PRIMARY KEY,
  baseline_id TEXT NOT NULL REFERENCES visual_baselines(id) ON DELETE CASCADE,
  actual_evidence_id TEXT NOT NULL REFERENCES evidence(id),
  diff_evidence_id TEXT REFERENCES evidence(id),
  diff_ratio REAL NOT NULL,
  findings TEXT NOT NULL DEFAULT '[]',   -- overflow/overlap/alignment/etc. with regions
  triage TEXT NOT NULL CHECK (triage IN ('new','accepted','bug','ignored')),
  test_result_id TEXT REFERENCES test_results(id),
  created_at TEXT NOT NULL
);

CREATE TABLE suites (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('smoke','regression','custom')),
  UNIQUE (project_id, name)
);
CREATE TABLE suite_test_cases (
  suite_id TEXT NOT NULL REFERENCES suites(id) ON DELETE CASCADE,
  test_case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (suite_id, test_case_id)
);

CREATE TABLE schedules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  suite_id TEXT NOT NULL REFERENCES suites(id) ON DELETE CASCADE,
  cron TEXT NOT NULL, environment_id TEXT REFERENCES environments(id),
  targets TEXT NOT NULL,                 -- JSON device/browser matrix
  enabled INTEGER NOT NULL DEFAULT 1, next_run_at TEXT
);

CREATE TABLE audit_log (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL,
  actor      TEXT NOT NULL,              -- 'user' | 'agent:<session>[/<role>]' | 'system' | 'scheduler'
  action     TEXT NOT NULL,              -- e.g. testcase.create, result.record, approval.decide, project.delete
  project_id TEXT,                       -- no FK: audit rows survive project deletion
  subject_type TEXT, subject_id TEXT,
  details    TEXT NOT NULL DEFAULT '{}', -- redacted JSON
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL               -- sha256(prev_hash || canonical row) — tamper evidence
);
CREATE INDEX audit_project_time ON audit_log(project_id, ts);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
  link TEXT, read_at TEXT, created_at TEXT NOT NULL
);

CREATE TABLE build_audits (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL                     -- existing BuildAudit JSON
);
```

## 6. Coverage queries

Coverage is computed from rows, never from what the agent says. The definitions live in one module
(`@mobpilot/coverage`, see ARCHITECTURE_V2 §6) and are backed by views like:

```sql
-- latest result per test case
CREATE VIEW latest_results AS
SELECT r.* FROM test_results r
WHERE r.executed_at = (SELECT MAX(executed_at) FROM test_results x WHERE x.test_case_id = r.test_case_id);

-- requirement coverage: a requirement is "verified" only if every linked case has a latest PASS
SELECT q.id,
       COUNT(rt.test_case_id)                                   AS cases_linked,
       SUM(lr.status IS NOT NULL)                               AS cases_executed,
       SUM(lr.status = 'PASS')                                  AS cases_passed,
       SUM(lr.status = 'FAIL')                                  AS cases_failed,
       SUM(lr.status IN ('BLOCKED','ERROR'))                    AS cases_blocked_or_error
FROM requirements q
LEFT JOIN requirement_test_cases rt ON rt.requirement_id = q.id
LEFT JOIN latest_results lr ON lr.test_case_id = rt.test_case_id
WHERE q.project_id = ? AND q.status <> 'out_of_scope'
GROUP BY q.id;
```

## 7. Migration from JSON

1. **M001** creates the schema above.
2. **Importer** (`store/src/import-json.ts`) runs once when `mobpilot.db` has no `import_done` marker:
   - Reads every `projects/<pid>/**.json` with the existing reader, validates with Zod, and skips and logs
     invalid files instead of aborting.
   - Maps entities:

     | Today | Becomes |
     |---|---|
     | `Run` | `executions` + one `execution_attempts` row + `test_results` (`source='runner'`) |
     | Test case `status` passed/failed/blocked | **not** imported as a result (no provenance); kept in a `legacy_status` column and shown as "legacy, unverified" until re-executed |
     | `Script` | `scripts` + one `script_versions` row (only the latest code exists today) |
     | `Script.covers` / `Bug.testCaseCode` | link rows, resolved by code |
     | Artifacts | `evidence` (computes `sha256`) |
     | Docs | absolute paths become relative paths |

   - Runs in a single transaction. On failure nothing is committed and the app keeps using JSON.
3. The JSON tree is **left in place, read-only**, as the backup for at least one release. Rollback means deleting
   `mobpilot.db`.
4. `Store`'s public API keeps its signatures (`store.testCases.list(pid)` and so on). Routes are unchanged in
   Phase 1, and the compatibility layer maps rows back to today's shared types, including a computed `status`.

Each later migration is a numbered SQL file with a checksum in `schema_migrations`. The app refuses to start
on a checksum mismatch and never edits an applied migration.

## 8. Backup and restore

- `POST /api/v1/system/backup` runs `VACUUM INTO '<backups>/mobpilot-<ts>.db'` (consistent online snapshot)
  and zips it together with `projects/*/evidence` and `docs` into `mobpilot-backup-<ts>.zip`.
- An automatic snapshot is taken before every migration and kept for the last 5.
- Restore runs offline at startup: validate the zip, check `schema_migrations`, swap the files, restart.

## 9. Repository layer

```
packages/store/src/
  db.ts              Db interface + node:sqlite adapter (+ better-sqlite3 adapter if option B)
  migrate.ts         migration runner
  migrations/*.sql
  repos/             one file per aggregate: projects, requirements, testcases, scripts, executions,
                     bugs, approvals, evidence, locks, audit, …
  compat.ts          Store façade with today's API (keeps http-api routes working)
  import-json.ts
```

Every write that changes more than one table runs inside `db.transaction()`. Every mutating repository call
appends an `audit_log` row in the same transaction.
