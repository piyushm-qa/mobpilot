import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Project {
  id: string;
  name: string;
  tests: string[];   // .mob file names without the extension
}

// A project id / test name may only be alphanumerics, `_` and `-`. This
// allowlist rejects empty strings, `.`, `..`, path separators, and anything
// else that could escape or bypass the projects-root subdirectory mapping.
const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

function assertSafeSegment(segment: string): void {
  if (!SAFE_SEGMENT.test(segment)) {
    // Named so the HTTP layer maps a bad URL segment to 400, not 500.
    const error = new Error(`invalid path segment: ${segment}`);
    error.name = 'InvalidSegmentError';
    throw error;
  }
}

/** Lists `.mob` test projects under a root directory. */
export class ProjectStore {
  constructor(private readonly root: string) {}

  async listProjects(): Promise<Project[]> {
    let entries;
    try {
      entries = await readdir(this.root, { withFileTypes: true });
    } catch (err) {
      // A missing root is fine (no projects yet); anything else is a real error.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return [];
    }
    const projects: Project[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const files = await readdir(join(this.root, entry.name));
      const tests = files
        .filter((f) => f.endsWith('.mob'))
        .map((f) => f.slice(0, -'.mob'.length))
        .sort();
      projects.push({ id: entry.name, name: entry.name, tests });
    }
    return projects.sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Reads a `.mob` file and returns the parsed (unvalidated) JSON. */
  async readScript(projectId: string, name: string): Promise<unknown> {
    assertSafeSegment(projectId);
    assertSafeSegment(name);
    const filePath = join(this.root, projectId, `${name}.mob`);
    try {
      return JSON.parse(await readFile(filePath, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        // Named so the HTTP layer maps a missing test file to 404.
        const e = new Error(`test not found: ${projectId}/${name}`);
        e.name = 'TestNotFoundError';
        throw e;
      }
      throw err;
    }
  }
}
