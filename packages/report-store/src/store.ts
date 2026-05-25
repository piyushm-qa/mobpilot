import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunResult } from '@mobpilot/shared';
import type { RunKind, RunRecord, RunRecordSummary } from './types';

/** Blocks path-traversal via the `id` URL parameter — run ids are uuids. */
const SAFE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Persists test runs as one JSON file per run under a root directory. */
export class ReportStore {
  constructor(private readonly root: string) {}

  async save(kind: RunKind, deviceId: string, result: RunResult): Promise<RunRecord> {
    await mkdir(this.root, { recursive: true });
    const record: RunRecord = {
      id: randomUUID(),
      kind,
      deviceId,
      result,
      savedAt: new Date().toISOString(),
    };
    await writeFile(
      join(this.root, `${record.id}.json`),
      JSON.stringify(record, null, 2),
      'utf8',
    );
    return record;
  }

  async list(): Promise<RunRecordSummary[]> {
    let files: string[];
    try {
      files = await readdir(this.root);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const summaries: RunRecordSummary[] = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      let raw: string;
      try {
        raw = await readFile(join(this.root, file), 'utf8');
      } catch (err) {
        // a run file deleted between readdir and read — skip it
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw err;
      }
      const record = JSON.parse(raw) as RunRecord;
      summaries.push({
        id: record.id,
        kind: record.kind,
        deviceId: record.deviceId,
        name: record.result.name,
        status: record.result.status,
        savedAt: record.savedAt,
        durationMs: record.result.durationMs,
      });
    }
    return summaries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async get(id: string): Promise<RunRecord | null> {
    if (!SAFE_ID.test(id)) return null;
    try {
      return JSON.parse(
        await readFile(join(this.root, `${id}.json`), 'utf8'),
      ) as RunRecord;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }
}
