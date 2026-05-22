import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Project {
  id: string;
  name: string;
  tests: string[];   // .mob file names without the extension
}

/** Rejects path segments that could escape the projects root. */
function assertSafeSegment(segment: string): void {
  if (segment.length === 0 || segment.includes('/') || segment.includes('\\')
      || segment.includes('..')) {
    throw new Error(`invalid path segment: ${segment}`);
  }
}

/** Lists `.mob` test projects under a root directory. */
export class ProjectStore {
  constructor(private readonly root: string) {}

  async listProjects(): Promise<Project[]> {
    let entries;
    try {
      entries = await readdir(this.root, { withFileTypes: true });
    } catch {
      return [];   // root does not exist yet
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
    const path = join(this.root, projectId, `${name}.mob`);
    return JSON.parse(await readFile(path, 'utf8'));
  }
}
