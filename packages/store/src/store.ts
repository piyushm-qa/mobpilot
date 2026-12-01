import { appendFile, mkdir, readFile, copyFile, writeFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type {
  Artifact, ArtifactKind, Bug, BuildAudit, DocKind, Project, ProjectDoc, ProjectInput, Run, Script,
  Session, StoredEvent, AgentEvent, TestCase, TestCaseRegeneration, Insight, InsightReport,
} from '@mobpilot/shared';
import { newId, NotFoundError, safeSegment } from './ids';
import { KeyedLock, readAllJson, readJson, removePath, writeJson } from './json-file';

type Entity = { id: string; projectId: string; createdAt?: string; startedAt?: string; updatedAt?: string };

const now = (): string => new Date().toISOString();

const stamp = (e: Entity): string => e.createdAt ?? e.startedAt ?? '';
const byCreatedDesc = (a: Entity, b: Entity): number => stamp(b).localeCompare(stamp(a));

/** A directory of `<id>.json` documents scoped to one project. */
class Collection<T extends Entity> {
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
    return (await readAllJson<T>(this.dir(projectId))).sort(byCreatedDesc);
  }

  async get(projectId: string, id: string): Promise<T> {
    const v = await readJson<T>(this.file(projectId, id));
    if (!v) throw new NotFoundError(`${this.label} ${id}`);
    return v;
  }

  async find(projectId: string, id: string): Promise<T | undefined> {
    return readJson<T>(this.file(projectId, id));
  }

  async put(value: T): Promise<T> {
    await writeJson(this.file(value.projectId, value.id), value);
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
    await removePath(this.file(projectId, id));
  }
}

/**
 * MobPilot's on-disk workspace:
 *
 *   <root>/projects/<projectId>/
 *     project.json
 *     docs/<docId>.json, docs/files/<docId>-<name>
 *     sessions/<sessionId>.json, sessions/<sessionId>.events.ndjson
 *     testcases/ bugs/ scripts/ runs/ artifacts/ (one JSON per entity)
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
  /** Product insights reviews: the findings, and the report around them (one document, id "report"). */
  readonly insights: Collection<Insight>;
  readonly insightReports: Collection<InsightReport>;
  private readonly seqs = new Map<string, number>();

  constructor(readonly root: string) {
    this.testCases = new Collection(this, 'testcases', 'test case');
    this.bugs = new Collection(this, 'bugs', 'bug');
    this.scripts = new Collection(this, 'scripts', 'script');
    this.runs = new Collection(this, 'runs', 'run');
    this.artifacts = new Collection(this, 'artifacts', 'artifact');
    this.sessions = new Collection(this, 'sessions', 'session');
    this.docs = new Collection(this, 'docs', 'document');
    this.audits = new Collection(this, 'audits', 'build audit');
    this.regenerations = new Collection(this, 'regenerations', 'test-case regeneration');
    this.insights = new Collection(this, 'insights', 'finding');
    this.insightReports = new Collection(this, 'insight-report', 'insights report');
  }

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
      const p = await readJson<Project>(join(this.root, 'projects', d, 'project.json'));
      if (p) out.push(p);
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getProject(id: string): Promise<Project> {
    const p = await readJson<Project>(join(this.projectDir(id), 'project.json'));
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

  /** Appends an event; streaming text deltas are not persisted (the final text is). */
  async appendEvent(projectId: string, sessionId: string, event: AgentEvent): Promise<StoredEvent> {
    const key = `${projectId}/${sessionId}`;
    let seq = this.seqs.get(key);
    if (seq === undefined) seq = (await this.readEvents(projectId, sessionId)).length;
    const stored = { ...event, seq, ts: now() } as StoredEvent;
    // Deltas are transient (never persisted), so they must not consume a seq:
    // persisted seqs stay dense and survive a restart (seq = line count).
    if (event.kind === 'text_delta') return stored;
    this.seqs.set(key, seq + 1);
    {
      await this.lock.run(`events/${key}`, async () => {
        const file = this.eventsFile(projectId, sessionId);
        await mkdir(join(this.projectDir(projectId), 'sessions'), { recursive: true });
        await appendFile(file, `${JSON.stringify(stored)}\n`, 'utf8');
      });
    }
    return stored;
  }

  async readEvents(projectId: string, sessionId: string): Promise<StoredEvent[]> {
    let raw: string;
    try {
      raw = await readFile(this.eventsFile(projectId, sessionId), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const out: StoredEvent[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line) as StoredEvent); } catch { /* skip torn line */ }
    }
    return out;
  }

  async deleteSession(projectId: string, sessionId: string): Promise<void> {
    await this.sessions.remove(projectId, sessionId);
    await removePath(this.eventsFile(projectId, sessionId));
    this.seqs.delete(`${projectId}/${sessionId}`);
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
    return readJson<T>(join(this.root, 'settings.json'));
  }

  async writeSettings(value: unknown): Promise<void> {
    await writeJson(join(this.root, 'settings.json'), value);
  }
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
