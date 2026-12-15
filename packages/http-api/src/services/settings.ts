import type { AppSettings, SavedAccounts } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';

/** Encrypts secrets at rest (Electron safeStorage in the app; identity in tests). */
export interface SecretCodec {
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

export const plainCodec: SecretCodec = { encrypt: (s) => s, decrypt: (s) => s };

/** `account:<id>`: the key or token of an account added in Settings → Agent. */
export type SecretName = 'clickupToken' | 'jiraToken' | 'groqApiKey' | `account:${string}`;

interface Persisted {
  settings: Partial<AppSettings>;
  secrets: Partial<Record<SecretName, string>>;
  /**
   * The accounts agents run on, per program in fallback order (Settings → Agent). Kept apart from the settings, so
   * their emails are not in every `GET /settings`.
   */
  accounts?: SavedAccounts;
}

const DEFAULTS: AppSettings = { appiumPort: 4723, onboardingDone: false, autoSaveBugs: true };

/** App-wide settings + encrypted integration secrets, persisted in the workspace. */
export class SettingsService {
  private cache: Persisted | null = null;
  private readonly listeners = new Set<(s: AppSettings) => void>();

  constructor(private readonly store: Store, private readonly codec: SecretCodec) {}

  private async load(): Promise<Persisted> {
    this.cache ??= (await this.store.readSettings<Persisted>()) ?? { settings: {}, secrets: {} };
    this.cache.settings ??= {};
    this.cache.secrets ??= {};
    return this.cache;
  }

  async get(): Promise<AppSettings> {
    const p = await this.load();
    const s: AppSettings = { ...DEFAULTS, ...p.settings };
    if (s.clickup) s.clickup = { ...s.clickup, hasToken: Boolean(p.secrets.clickupToken) };
    if (s.jira) s.jira = { ...s.jira, hasToken: Boolean(p.secrets.jiraToken) };
    s.voice = { hasGroqKey: Boolean(p.secrets.groqApiKey) };
    return s;
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    const p = await this.load();
    p.settings = { ...p.settings, ...patch };
    await this.store.writeSettings(p);
    const next = await this.get();
    for (const fn of this.listeners) fn(next);
    return next;
  }

  async setSecret(name: SecretName, value: string | null): Promise<void> {
    const p = await this.load();
    if (value) p.secrets[name] = this.codec.encrypt(value);
    else delete p.secrets[name];
    await this.store.writeSettings(p);
  }

  async secret(name: SecretName): Promise<string | undefined> {
    const v = (await this.load()).secrets[name];
    if (!v) return undefined;
    try { return this.codec.decrypt(v); } catch { return undefined; }
  }

  /** The saved accounts, a copy (the account service changes them one at a time). */
  async agentAccounts(): Promise<SavedAccounts> {
    return structuredClone((await this.load()).accounts ?? {});
  }

  async saveAgentAccounts(next: SavedAccounts): Promise<void> {
    const p = await this.load();
    p.accounts = structuredClone(next);
    await this.store.writeSettings(p);
  }

  onChange(fn: (s: AppSettings) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
