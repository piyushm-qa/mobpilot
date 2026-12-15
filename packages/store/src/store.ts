import { appendFile, mkdir, open, readFile, copyFile, writeFile, stat, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type {
  ApprovedCases, Artifact, ArtifactKind, Bug, BuildAudit, DocKind, Project, ProjectDoc, ProjectInput, Run, Script,
  Session, StoredEvent, AgentEvent, TestCase, TestCaseRegeneration, Insight, InsightReport, PassCaseResult, PassItem, TestPass, ToolImage,
  Team, Handoff,
} from '@mobpilot/shared';
import { InvalidSegmentError, newId, NotFoundError, safeSegment } from './ids';
import { KeyedLock, jsonFiles, mapLimited, parseJson, readJson, removePath, renameWithRetry, writeJson } from './json-file';

type Entity = { id: string; projectId: string; createdAt?: string; startedAt?: string; updatedAt?: string };

const now = (): string => new Date().toISOString();

const stamp = (e: Entity): string => e.createdAt ?? e.startedAt ?? '';
const byCreatedDesc = (a: Entity, b: Entity): number => stamp(b).localeCompare(stamp(a));

/** A directory of `<id>.json` documents scoped to one project. */
class Collection<T extends Entity> {
  /**
   * The text of files already read, by project and file name. Lists are read on almost every change an agent
   * makes, and a big project has thousands of files. Only this class writes them, so its own writes keep the
   * copy right; each list still looks up which files exist. Text, not objects: every caller gets its own copy.
   */
  private readonly texts = new Map<string, Map<string, string>>();
  /** Writes so far, per file: a file read while it was being rewritten is not kept. */
  private readonly writes = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly dirName: string,
    private readonly label: string,
  ) {}

  private dir(projectId: string): string {
    return join(this.store.projectDir(projectId), this.dirName);
  }

  private file(projectId: string, id: string): string {
    return join(this.dir(projectId), `${safeSegment(id)}.json`);
  }

  async list(projectId: string): Promise<T[]> {
    const dir = this.dir(projectId);
    const names = await jsonFiles(dir);
    let kept = this.texts.get(projectId);
    if (!kept) { kept = new Map(); this.texts.set(projectId, kept); }
    const files = new Set(names);
    for (const n of kept.keys()) if (!files.has(n)) kept.delete(n);
    const all = await mapLimited(names, async (n): Promise<T | undefined> => {
      let text = kept.get(n);
      if (text === undefined) {
        const path = join(dir, n);
        const before = this.writes.get(path);
        try { text = await readFile(path, 'utf8'); } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw e;
        }
        if (this.writes.get(path) === before) kept.set(n, text);
      }
      return parseJson<T>(text, () => this.store.damaged(join(dir, n)));
    });
    return all.filter((v) => v !== undefined).sort(byCreatedDesc);
  }

  async get(projectId: string, id: string): Promise<T> {
    const v = await this.find(projectId, id);
    if (!v) throw new NotFoundError(`${this.label} ${id}`);
    return v;
  }

  async find(projectId: string, id: string): Promise<T | undefined> {
    return readJson<T>(this.file(projectId, id), this.store.damaged);
  }

  async put(value: T): Promise<T> {
    const path = this.file(value.projectId, value.id);
    this.forget(value.projectId, path);
    await writeJson(path, value);
    this.forget(value.projectId, path);
    return value;
  }

  /** Read-modify-write under a per-entity lock. */
  async update(projectId: string, id: string, patch: (cur: T) => T): Promise<T> {
    return this.store.lock.run(`${this.dirName}/${projectId}/${id}`, async () => {
      const cur = await this.get(projectId, id);
      const next = patch(cur);
      if ('updatedAt' in next) (next as { updatedAt?: string }).updatedAt = now();
      return this.put(next);
    });
  }

  async remove(projectId: string, id: string): Promise<void> {
    const path = this.file(projectId, id);
    this.forget(projectId, path);
    await removePath(path);
    this.forget(projectId, path);
  }

  /** Drops the copy of a file that is changing; also stops a read that began before the change from being kept. */
  private forget(projectId: string, path: string): void {
    this.texts.get(projectId)?.delete(basename(path));
    this.writes.set(path, (this.writes.get(path) ?? 0) + 1);
  }
}

/**
 * MobPilot's on-disk workspace:
 *
 *   <root>/projects/<projectId>/
 *     project.json
 *     docs/<docId>.json, docs/files/<docId>-<name>
 *     sessions/<sessionId>.json, sessions/<sessionId>.events.ndjson
 *     sessions/<sessionId>.images/<seq>-<n>.<ext> (tool-result screenshots, kept out of the log)
 *     testcases/ bugs/ scripts/ runs/ artifacts/ (one JSON per entity)
 *     passes/<passId>.json, passes/<passId>.items.ndjson, passes/<passId>.results.ndjson
 *     teams/<teamId>.json, teams/<teamId>.handoffs.ndjson (team runs and their hand-offs)
 *     artifacts/files/<file>
 */
export class Store {
  readonly lock = new KeyedLock();
  readonly testCases: Collection<TestCase>;
  readonly bugs: Collection<Bug>;
  readonly scripts: Collection<Script>;
  readonly runs: Collection<Run>;
  readonly artifacts: Collection<Artifact>;
  readonly sessions: Collection<Session>;
  readonly docs: Collection<ProjectDoc & { createdAt: string }>;
  readonly audits: Collection<BuildAudit>;
  /** Test-case regenerations, each with a copy of the cases it started from. */
  readonly regenerations: Collection<TestCaseRegeneration>;
  /** The test-case titles the user approved in a session or team run (its id), so the agent saves those and no others. */
  readonly approvedCases: Collection<ApprovedCases>;
  /** Product insights reviews: the findings, and the report around them (one document, id "report"). */
  readonly insights: Collection<Insight>;
  readonly insightReports: Collection<InsightReport>;
  /** Retest and regression passes: a small header each; its cases and results are NDJSON files beside it. */
  readonly passes: Collection<TestPass>;
  /** Team runs (one agent per phone or portal): a header each; their hand-offs are an NDJSON file beside it. */
  readonly teams: Collection<Team>;
  private readonly seqs = new Map<string, number>();
  /** Damaged files already reported: lists are read often, so each is named once. */
  private readonly reported = new Set<string>();

  /** `onDamaged` hears of each saved file that can't be read (a power cut while it was being saved). It is then skipped. */
  constructor(readonly root: string, private readonly onDamaged?: (path: string) => void) {
    this.testCases = new Collection(this, 'testcases', 'test case');
    this.bugs = new Collection(this, 'bugs', 'bug');
    this.scripts = new Collection(this, 'scripts', 'script');
    this.runs = new Collection(this, 'runs', 'run');
    this.artifacts = new Collection(this, 'artifacts', 'artifact');
    this.sessions = new Collection(this, 'sessions', 'session');
    this.docs = new Collection(this, 'docs', 'document');
    this.audits = new Collection(this, 'audits', 'build audit');
    this.regenerations = new Collection(this, 'regenerations', 'test-case regeneration');
    this.approvedCases = new Collection(this, 'approved-cases', 'approved test-case list');
    this.insights = new Collection(this, 'insights', 'finding');
    this.insightReports = new Collection(this, 'insight-report', 'insights report');
    this.passes = new Collection(this, 'passes', 'test pass');
    this.teams = new Collection(this, 'teams', 'team run');
  }

  /** Reports a damaged file, once. */
  readonly damaged = (path: string): void => {
    if (this.reported.has(path)) return;
    this.reported.add(path);
    this.onDamaged?.(path);
  };

  projectDir(projectId: string): string {
    return join(this.root, 'projects', safeSegment(projectId));
  }

  artifactsDir(projectId: string): string {
    return join(this.projectDir(projectId), 'artifacts', 'files');
  }

  docsDir(projectId: string): string {
    return join(this.projectDir(projectId), 'docs', 'files');
  }

  /** Scratch directory where a script is materialised for execution/export. */
  workDir(projectId: string, name: string): string {
    return join(this.projectDir(projectId), 'work', safeSegment(name));
  }

  // ─── Projects ─────────────────────────────────────────────────────────────

  async listProjects(): Promise<Project[]> {
    const dirs = await readAllJsonDirs(join(this.root, 'projects'));
    const out: Project[] = [];
    for (const d of dirs) {
      const p = await readJson<Project>(join(this.root, 'projects', d, 'project.json'), this.damaged);
      if (p) out.push(p);
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getProject(id: string): Promise<Project> {
    const p = await readJson<Project>(join(this.projectDir(id), 'project.json'), this.damaged);
    if (!p) throw new NotFoundError(`project ${id}`);
    return p;
  }

  async createProject(input: ProjectInput, id?: string): Promise<Project> {
    const ts = now();
    const project: Project = { ...input, id: id ? safeSegment(id) : newId('prj'), createdAt: ts, updatedAt: ts };
    await writeJson(join(this.projectDir(project.id), 'project.json'), project);
    return project;
  }

  async updateProject(id: string, patch: Partial<ProjectInput>): Promise<Project> {
    return this.lock.run(`project/${id}`, async () => {
      const cur = await this.getProject(id);
      const next: Project = { ...cur, ...patch, id: cur.id, createdAt: cur.createdAt, updatedAt: now() };
      await writeJson(join(this.projectDir(id), 'project.json'), next);
      return next;
    });
  }

  async deleteProject(id: string): Promise<void> {
    await removePath(this.projectDir(id));
  }

  // ─── Sessions & events ────────────────────────────────────────────────────

  async createSession(input: Omit<Session, 'id' | 'createdAt' | 'updatedAt'>): Promise<Session> {
    const ts = now();
    return this.sessions.put({ ...input, id: newId('ses'), createdAt: ts, updatedAt: ts });
  }

  private eventsFile(projectId: string, sessionId: string): string {
    return join(this.projectDir(projectId), 'sessions', `${safeSegment(sessionId)}.events.ndjson`);
  }

  private imagesDir(projectId: string, sessionId: string): string {
    return join(this.projectDir(projectId), 'sessions', `${safeSegment(sessionId)}.images`);
  }

  /**
   * A session's hand-over files: its conversation as text for the agent that takes it over to search, and the summary
   * each new agent was given. Beside the session's own log, not in the agent view every session of the project shares.
   */
  handoverDir(projectId: string, sessionId: string): string {
    return join(this.projectDir(projectId), 'sessions', `${safeSegment(sessionId)}.handover`);
  }

  /** Path of a screenshot saved from a session's tool result. Only names the store writes itself are accepted. */
  sessionImagePath(projectId: string, sessionId: string, name: string): string {
    if (!IMAGE_NAME.test(name)) throw new InvalidSegmentError(name);
    return join(this.imagesDir(projectId, sessionId), name);
  }

  /**
   * Saves a tool result's pictures as files and returns the event with references in place of the data.
   * A long test session takes thousands of screenshots: kept inline they made one log over 500 MB, too large to read.
   */
  private async saveImages(projectId: string, sessionId: string, event: StoredEvent): Promise<StoredEvent> {
    if (event.kind !== 'tool_result' || !event.images?.some((i) => i.data !== undefined)) return event;
    const kept: ToolImage[] = [];
    for (const [i, img] of event.images.entries()) {
      if (img.data === undefined) { if (img.file) kept.push(img); continue; }
      // Types an <img> shows without running anything; others (SVG can carry script) are not kept.
      const ext = IMAGE_EXT[img.mimeType];
      if (!ext) continue;
      const file = `${event.seq}-${i}.${ext}`;
      const path = this.sessionImagePath(projectId, sessionId, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.from(img.data, 'base64'));
      kept.push({ mimeType: img.mimeType, file });
    }
    const { images: _inline, ...rest } = event;
    return (kept.length ? { ...rest, images: kept } : rest) as StoredEvent;
  }

  /** Appends an event; streaming text deltas are not persisted (the final text is). */
  async appendEvent(projectId: string, sessionId: string, event: AgentEvent): Promise<StoredEvent> {
    const key = `${projectId}/${sessionId}`;
    let seq = this.seqs.get(key);
    if (seq === undefined) {
      const past = await this.readEvents(projectId, sessionId);
      // Past a lost event the last number is higher than the count.
      seq = Math.max(past.length, (past.at(-1)?.seq ?? -1) + 1);
    }
    let stored = { ...event, seq, ts: now() } as StoredEvent;
    // Deltas are transient (never persisted), so they must not consume a seq:
    // persisted seqs stay dense and survive a restart (seq = line count, unless a crash lost a line).
    if (event.kind === 'text_delta') return stored;
    this.seqs.set(key, seq + 1);
    stored = await this.saveImages(projectId, sessionId, stored);
    {
      await this.lock.run(`events/${key}`, async () => {
        const file = this.eventsFile(projectId, sessionId);
        await mkdir(join(this.projectDir(projectId), 'sessions'), { recursive: true });
        await appendFile(file, `${JSON.stringify(stored)}\n`, 'utf8');
      });
    }
    return stored;
  }

  /** A session's events, read line by line: a long session's log can be larger than one string may hold. */
  async readEvents(projectId: string, sessionId: string): Promise<StoredEvent[]> {
    const events: StoredEvent[] = [];
    let inline = false;
    await forEachLine(this.eventsFile(projectId, sessionId), (line) => {
      if (inline || !line.trim()) return;
      let e: StoredEvent;
      try { e = JSON.parse(line) as StoredEvent; } catch { return; /* skip torn line */ }
      // A log written before screenshots were saved as files: stop holding its pictures in memory.
      if (hasInlineImages(e)) { inline = true; events.length = 0; return; }
      events.push(e);
    });
    if (!inline) return events;
    return this.lock.run(`events/${projectId}/${sessionId}`, () => this.moveInlineImages(projectId, sessionId));
  }

  /**
   * Rewrites an older session log once, moving its inline screenshots to files. Every line and
   * seq stays, so numbering continues where it was. Runs under the log's lock, so no append interleaves.
   */
  private async moveInlineImages(projectId: string, sessionId: string): Promise<StoredEvent[]> {
    const file = this.eventsFile(projectId, sessionId);
    const events: StoredEvent[] = [];
    const lines: string[] = [];
    let moved = false;
    await forEachLine(file, async (line) => {
      if (!line.trim()) return;
      let e: StoredEvent | undefined;
      try { e = JSON.parse(line) as StoredEvent; } catch { /* a torn line is kept as it is and skipped on read */ }
      if (e && hasInlineImages(e)) {
        e = await this.saveImages(projectId, sessionId, e);
        line = JSON.stringify(e);
        moved = true;
      }
      if (e) events.push(e);
      lines.push(line);
    });
    if (!moved) return events; // another reader moved them first
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(tmp, lines.map((l) => `${l}\n`).join(''), 'utf8');
      await renameWithRetry(tmp, file);
    } catch {
      // The screenshots are saved and these events point at them; the log is rewritten on the next read.
      await rm(tmp, { force: true }).catch(() => undefined);
    }
    return events;
  }

  async deleteSession(projectId: string, sessionId: string): Promise<void> {
    await this.sessions.remove(projectId, sessionId);
    await removePath(this.eventsFile(projectId, sessionId));
    await removePath(this.imagesDir(projectId, sessionId));
    await removePath(this.handoverDir(projectId, sessionId));
    this.seqs.delete(`${projectId}/${sessionId}`);
  }

  // ─── Retest and regression passes ─────────────────────────────────────────
  // Not .json, so the collection's list() never reads them: a full pass can hold thousands of cases.

  private passFile(projectId: string, passId: string, part: 'items' | 'results'): string {
    return join(this.projectDir(projectId), 'passes', `${safeSegment(passId)}.${part}.ndjson`);
  }

  /** Writes the cases a pass covers, once, when it starts. */
  async writePassItems(projectId: string, passId: string, items: PassItem[]): Promise<void> {
    const file = this.passFile(projectId, passId, 'items');
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, items.map((i) => `${JSON.stringify(i)}\n`).join(''), 'utf8');
    await renameWithRetry(tmp, file);
  }

  async readPassItems(projectId: string, passId: string): Promise<PassItem[]> {
    return readNdjson<PassItem>(this.passFile(projectId, passId, 'items'));
  }

  /** Appends one case result. Results are never rewritten: the newest result of a case counts. */
  async appendPassResult(projectId: string, passId: string, result: PassCaseResult): Promise<void> {
    await this.lock.run(`pass-results/${projectId}/${passId}`, async () => {
      const file = this.passFile(projectId, passId, 'results');
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(result)}\n`, 'utf8');
    });
  }

  async readPassResults(projectId: string, passId: string): Promise<PassCaseResult[]> {
    return readNdjson<PassCaseResult>(this.passFile(projectId, passId, 'results'));
  }

  async deletePass(projectId: string, passId: string): Promise<void> {
    await this.passes.remove(projectId, passId);
    await rm(this.passFile(projectId, passId, 'items'), { force: true });
    await rm(this.passFile(projectId, passId, 'results'), { force: true });
  }

  // ─── Team runs ────────────────────────────────────────────────────────────

  private handoffFile(projectId: string, teamId: string): string {
    return join(this.projectDir(projectId), 'teams', `${safeSegment(teamId)}.handoffs.ndjson`);
  }

  /** Appends a hand-off as it is now (sent, taken, answered). Records are never rewritten: the newest per id counts. */
  async appendHandoff(projectId: string, handoff: Handoff): Promise<void> {
    await this.lock.run(`handoffs/${projectId}/${handoff.teamId}`, async () => {
      const file = this.handoffFile(projectId, handoff.teamId);
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(handoff)}\n`, 'utf8');
    });
  }

  /** A team's hand-offs, each as its newest record, oldest first. */
  async readHandoffs(projectId: string, teamId: string): Promise<Handoff[]> {
    const latest = new Map<string, Handoff>();
    for (const h of await readNdjson<Handoff>(this.handoffFile(projectId, teamId))) latest.set(h.id, h);
    return [...latest.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async deleteTeam(projectId: string, teamId: string): Promise<void> {
    await this.teams.remove(projectId, teamId);
    await rm(this.handoffFile(projectId, teamId), { force: true });
  }

  // ─── Artifacts ────────────────────────────────────────────────────────────

  async saveArtifact(
    projectId: string,
    kind: ArtifactKind,
    data: Buffer,
    opts: { ext: string; mime: string; label?: string },
  ): Promise<Artifact> {
    const id = newId('art');
    const file = `${id}${opts.ext.startsWith('.') ? opts.ext : `.${opts.ext}`}`;
    await mkdir(this.artifactsDir(projectId), { recursive: true });
    await writeFile(join(this.artifactsDir(projectId), file), data);
    return this.artifacts.put({ id, projectId, kind, file, mime: opts.mime, label: opts.label, createdAt: now() });
  }

  /** Copies an existing file into the artifact store (e.g. a Playwright trace). */
  async importArtifact(projectId: string, kind: ArtifactKind, srcPath: string, mime: string, label?: string): Promise<Artifact> {
    const id = newId('art');
    const file = `${id}${extname(srcPath)}`;
    await mkdir(this.artifactsDir(projectId), { recursive: true });
    await copyFile(srcPath, join(this.artifactsDir(projectId), file));
    return this.artifacts.put({ id, projectId, kind, file, mime, label, createdAt: now() });
  }

  artifactPath(a: Artifact): string {
    return join(this.artifactsDir(a.projectId), basename(a.file));
  }

  // ─── Documents ────────────────────────────────────────────────────────────

  async addDoc(
    projectId: string,
    name: string,
    data: Buffer,
    opts: { mime: string; kind: DocKind; text?: string },
  ): Promise<ProjectDoc> {
    const id = newId('doc');
    const cleanName = basename(name).replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'document';
    await mkdir(this.docsDir(projectId), { recursive: true });
    const path = join(this.docsDir(projectId), `${id}-${cleanName}`);
    await writeFile(path, data);
    let textPath: string | undefined;
    if (opts.text !== undefined) {
      textPath = join(this.docsDir(projectId), `${id}-${cleanName}.txt`);
      await writeFile(textPath, opts.text, 'utf8');
    }
    const ts = now();
    const doc = {
      id, projectId, name: cleanName, kind: opts.kind, mime: opts.mime,
      size: (await stat(path)).size, path, textPath, addedAt: ts, createdAt: ts,
    };
    await this.docs.put(doc);
    return doc;
  }

  async removeDoc(projectId: string, id: string): Promise<void> {
    const doc = await this.docs.find(projectId, id);
    if (doc) {
      await removePath(doc.path);
      if (doc.textPath) await removePath(doc.textPath);
    }
    await this.docs.remove(projectId, id);
  }

  // ─── Scripts ──────────────────────────────────────────────────────────────

  async saveScript(
    input: Omit<Script, 'id' | 'version' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): Promise<Script> {
    const ts = now();
    if (input.id) {
      const existing = await this.scripts.find(input.projectId, input.id);
      if (existing) {
        return this.scripts.update(input.projectId, input.id, (cur) => ({
          ...cur, ...input, id: cur.id, version: cur.version + 1, createdAt: cur.createdAt,
        }));
      }
    }
    return this.scripts.put({ ...input, id: input.id ?? newId('scr'), version: 1, createdAt: ts, updatedAt: ts });
  }

  // ─── Runs ─────────────────────────────────────────────────────────────────

  /** Marks runs flaky when the same script version has both passed and failed. */
  async markFlaky(projectId: string, scriptId: string, version: number): Promise<boolean> {
    const runs = (await this.runs.list(projectId))
      .filter((r) => r.scriptId === scriptId && r.scriptVersion === version);
    const flaky = runs.some((r) => r.status === 'passed') && runs.some((r) => r.status === 'failed');
    if (flaky) {
      for (const r of runs) if (!r.flaky) await this.runs.update(projectId, r.id, (c) => ({ ...c, flaky: true }));
    }
    return flaky;
  }

  // ─── Settings blob ────────────────────────────────────────────────────────

  async readSettings<T>(): Promise<T | undefined> {
    const path = join(this.root, 'settings.json');
    let bad = false;
    const value = await readJson<T>(path, () => { bad = true; });
    if (bad) {
      // The app starts with the defaults; the next save would write over what is left of these.
      await copyFile(path, join(this.root, 'settings.damaged.json')).catch(() => undefined);
      this.damaged(path);
    }
    return value;
  }

  async writeSettings(value: unknown): Promise<void> {
    await writeJson(join(this.root, 'settings.json'), value);
  }
}

/** One JSON value per line. A missing file is empty; a torn last line (a crash mid-append) is skipped. */
/** Screenshot types a session keeps, by file extension. */
const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
/** `<seq>-<index>.<ext>`: the only names saveImages writes, so a request can never point elsewhere. */
const IMAGE_NAME = /^\d{1,9}-\d{1,3}\.(png|jpg|webp|gif)$/;

const hasInlineImages = (e: StoredEvent): boolean =>
  e.kind === 'tool_result' && !!e.images?.some((i) => typeof i.data === 'string');

/** A line's text, without the empty bytes a power cut leaves where an append was lost: the line after them is whole. */
const lineText = (parts: Buffer[]): string => Buffer.concat(parts).toString('utf8').replace(/^\0+/, '');

/**
 * Calls `onLine` for each line of a file, reading 1 MB at a time, so a file larger than the
 * biggest possible string can still be read. Splitting on the newline byte never cuts a UTF-8 character.
 */
async function forEachLine(file: string, onLine: (line: string) => void | Promise<void>): Promise<void> {
  let fh: FileHandle;
  try {
    fh = await open(file, 'r');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let partial: Buffer[] = [];
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      const chunk = buf.subarray(0, bytesRead);
      let start = 0;
      for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, start)) {
        partial.push(chunk.subarray(start, nl));
        const line = lineText(partial);
        partial = [];
        start = nl + 1;
        await onLine(line);
      }
      // The buffer is reused by the next read, so keep a copy of the unfinished line.
      if (start < chunk.length) partial.push(Buffer.from(chunk.subarray(start)));
    }
    if (partial.length) await onLine(lineText(partial));
  } finally {
    await fh.close();
  }
}

async function readNdjson<T>(file: string): Promise<T[]> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const out: T[] = [];
  for (const line of raw.split('\n')) {
    const text = line.replace(/^\0+/, '');
    if (!text.trim()) continue;
    try { out.push(JSON.parse(text) as T); } catch { /* torn line */ }
  }
  return out;
}

async function readAllJsonDirs(dir: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  try {
    const ents = await readdir(dir, { withFileTypes: true });
    return ents.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

export { now };
