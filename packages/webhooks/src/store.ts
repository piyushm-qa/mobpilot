import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface WebhookRegistration {
  id: string;
  url: string;
  headers?: Record<string, string>;
  /** HMAC-SHA256 key for the x-mobpilot-signature header (registrations made before signing have none). */
  secret?: string;
  savedAt: string;
}

/** Defends `remove(id)` against path-traversal-style ids in URL parameters. */
const SAFE_ID = /^[A-Za-z0-9-]+$/;

/** Persists webhook registrations as a single JSON array file. */
export class WebhookStore {
  constructor(private readonly filePath: string) {}

  async list(): Promise<WebhookRegistration[]> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as WebhookRegistration[]) : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async register(url: string, headers?: Record<string, string>): Promise<WebhookRegistration> {
    const list = await this.list();
    const record: WebhookRegistration = {
      id: randomUUID(),
      url,
      ...(headers ? { headers } : {}),
      secret: randomBytes(32).toString('hex'),
      savedAt: new Date().toISOString(),
    };
    list.push(record);
    await this.write(list);
    return record;
  }

  async remove(id: string): Promise<boolean> {
    if (!SAFE_ID.test(id)) return false;
    const list = await this.list();
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return false;
    await this.write(next);
    return true;
  }

  private async write(list: WebhookRegistration[]): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(list, null, 2), 'utf8');
  }
}
