// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AGENT_IDS, CODEX_MODELS, type AgentHarnesses, type AppSettings } from '@mobpilot/shared';

let settings: Partial<AppSettings> = {};
/** The settings route merges what it gets, like the server: an agent sent as null goes back to its default. */
const put = vi.fn(async (_path: string, body: Record<string, unknown>) => {
  const agents = body['agents'] as Record<string, unknown> | undefined;
  settings = { ...settings, ...body, ...(agents ? { agents: Object.fromEntries(Object.entries({ ...settings.agents, ...agents }).filter(([, v]) => v)) } : {}) };
  return settings;
});
vi.mock('../../lib/api', () => ({ put: (p: string, b: Record<string, unknown>) => put(p, b), get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), subscribe: vi.fn() }));
/** What `GET /agents/models` gave: both programs, or a 404 from a MobPilot still running from before Codex. */
let harnesses: { data?: AgentHarnesses; error?: { status: number } } = {};
const checkAgain = vi.fn(async () => {});
const checkAccounts = vi.fn(async () => {});
vi.mock('../../lib/data', () => ({
  keys: { settings: 'settings', sessions: (id: string) => `p/${id}/ss`, agentModels: 'agents/models', agentAccounts: 'agents/accounts' },
  useSettings: () => ({ data: settings }),
  useAgentHarnesses: () => harnesses,
  // The accounts have their own tests (AgentAccounts.test.tsx).
  useAgentAccounts: () => ({ data: { claude: [], codex: [], signIns: [] } }),
  useSignIn: () => ({}),
  isOlderApi: (e: unknown) => (e as { status?: number } | undefined)?.status === 404,
  checkHarnessesAgain: () => checkAgain(),
  checkAccountsAgain: () => checkAccounts(),
}));
const invalidate = vi.fn();
vi.mock('../../lib/query', () => ({ invalidate: (k: string) => invalidate(k), setQueryData: vi.fn() }));
vi.mock('../../store/app', () => ({ useApp: (pick: (s: { go: () => void }) => unknown) => pick({ go: vi.fn() }) }));

const { AgentSection } = await import('./AgentSection');
const { ConfirmHost } = await import('../../ui');

const CODEX: AgentHarnesses['codex'] = {
  ready: true, detail: 'Signed in', version: '0.177.0', path: 'C:\\Users\\qa\\AppData\\Local\\OpenAI\\Codex\\bin\\codex.exe',
  models: CODEX_MODELS.filter((m) => ['gpt-6-luna', 'gpt-6.2-sol'].includes(m.id)),
};
const READY: AgentHarnesses = { claude: { ready: true, detail: 'Ready', version: '2.1.335', path: 'C:\\Users\\qa\\.local\\bin\\claude.exe' }, codex: CODEX };
const SIGNED_OUT: AgentHarnesses = { ...READY, codex: { ready: false, detail: 'Codex is not signed in. Open a terminal and run codex login.', version: '0.177.0', models: [] } };
const save = vi.fn(async (..._a: unknown[]) => true);

beforeEach(() => { settings = {}; harnesses = { data: READY }; });
afterEach(() => { cleanup(); put.mockClear(); save.mockClear(); invalidate.mockClear(); checkAgain.mockClear(); checkAccounts.mockClear(); });

const show = () => render(<><AgentSection save={save} /><ConfirmHost /></>);
const card = (title: string): HTMLElement => screen.getByRole('heading', { name: title }).closest('.rounded-card') as HTMLElement;
const select = (name: string): HTMLSelectElement => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const values = (s: HTMLSelectElement): string[] => Array.from(s.options, (o) => o.value);

describe('Settings → Agent: the programs that run agents', () => {
  it('shows whether Claude Code and Codex can run agents here, their versions and where they are', () => {
    show();
    const claude = card('Claude Code');
    expect(claude.textContent).toContain('Ready, version 2.1.335');
    // Where a working program is stays folded away until asked for.
    expect(claude.textContent).not.toContain('claude.exe');
    expect(within(claude).queryByRole('textbox')).toBeNull();
    const location = within(claude).getByRole('button', { name: 'Program location' });
    expect(location.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(location);
    expect(location.getAttribute('aria-expanded')).toBe('true');
    expect(claude.textContent).toContain('In use: C:\\Users\\qa\\.local\\bin\\claude.exe');
    expect(within(claude).getByRole('textbox')).toBeTruthy();
    const codex = card('Codex');
    expect(codex.textContent).toContain('Ready, version 0.177.0 · Signed in');
    // What a Codex agent sends to OpenAI is said where Codex is set up.
    expect(codex.textContent).toContain('sends what it reads, including screens, documents and test accounts, to OpenAI');
  });

  it("says why Codex can't run agents, and asks again on request", async () => {
    harnesses = { data: SIGNED_OUT };
    show();
    const codex = card('Codex');
    expect(codex.textContent).toContain('Codex is not signed in. Open a terminal and run codex login.');
    expect(codex.textContent).not.toContain('Ready');
    // A program that can't run shows where MobPilot looks for it, unasked.
    expect(within(codex).getByRole('button', { name: 'Program location' }).getAttribute('aria-expanded')).toBe('true');
    expect(within(codex).getByRole('textbox')).toBeTruthy();
    fireEvent.click(within(codex).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(checkAgain).toHaveBeenCalledTimes(1));
    // Every account is asked about first: the programs then use what they said.
    expect(checkAccounts).toHaveBeenCalledTimes(1);
  });

  it('saves where Codex is, then asks both programs again', async () => {
    show();
    const codex = card('Codex');
    fireEvent.click(within(codex).getByRole('button', { name: 'Program location' }));
    const input = within(codex).getByRole('textbox');
    fireEvent.change(input, { target: { value: ' D:\\Tools\\codex.exe ' } });
    fireEvent.click(within(codex).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ codexBin: 'D:\\Tools\\codex.exe' }, 'Codex path saved'));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith('agents/models'));
  });
});

describe("Settings → Agent: each agent's model", () => {
  it('lists every agent by the work it does, each on its model; helpers on Claude models only', () => {
    show();
    for (const group of ['Research', 'Writing', 'Testing', 'Chat and teams']) expect(screen.getByRole('region', { name: group })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Research' })).getAllByRole('combobox').map((s) => s.getAttribute('aria-label')))
      .toEqual(['Kickoff model', 'Explore model', 'Product insights model']);
    expect(select('Kickoff model').value).toBe('claude|claude-opus-5-5');
    expect(select('Generate scripts model').value).toBe('claude|claude-sonnet-5-5');
    expect(select('Generate scripts model').selectedOptions[0]!.textContent).toBe('Sonnet 5.5 (default)  ·  $2 / $10');
    expect(values(select('Kickoff model'))).toContain('codex|gpt-6.2-sol');
    expect(values(select('Helpers model')).filter((v) => v.startsWith('codex|'))).toEqual([]);
  });

  it("changes one agent's model", async () => {
    show();
    fireEvent.change(select('Explore model'), { target: { value: 'codex|gpt-6.2-sol' } });
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agents: { explore: { harness: 'codex', model: 'gpt-6.2-sol' } } }));
  });

  it("takes a model ID that isn't listed, and refuses one the agent can't run on or the CLI could read as a flag", async () => {
    show();
    fireEvent.change(select('Helpers model'), { target: { value: 'other' } });
    const input = screen.getByRole('textbox', { name: 'Helpers model ID' });
    const use = screen.getByRole('button', { name: 'Use' }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: 'gpt-6.2-sol' } });
    expect(screen.getByRole('alert').textContent).toBe('Helpers can only run on a Claude model.');
    expect(use.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '--dangerously-skip-permissions' } });
    expect(screen.getByRole('alert').textContent).toMatch(/^Use letters, digits, dots and hyphens/);
    fireEvent.change(input, { target: { value: 'claude-opus-4-8' } });
    expect(screen.getByText('Runs on Claude Code.')).toBeTruthy();
    fireEvent.click(use);
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agents: { helper: { harness: 'claude', model: 'claude-opus-4-8' } } }));
  });

  it('says which agents will not start while their program is not ready', () => {
    harnesses = { data: SIGNED_OUT };
    settings = { agents: { regression: { harness: 'codex', model: 'gpt-6.2-sol' } } };
    show();
    expect(select('Regression model').value).toBe('codex|gpt-6.2-sol');
    expect(screen.getByText(/Codex can.t run agents now, so Regression won.t start: Codex is not signed in/)).toBeTruthy();
    // No other agent can be moved to Codex while it is signed out.
    expect(values(select('Kickoff model')).filter((v) => v.startsWith('codex|'))).toEqual([]);
  });

  it('runs every agent on one model after asking, leaving helpers on Claude', async () => {
    show();
    fireEvent.change(select('Use one model for all'), { target: { value: 'codex|gpt-6.2-sol' } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Run every agent on GPT-6.2 Sol?');
    expect(dialog.textContent).toContain('Helpers stay on Claude: Claude Code starts them.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use for all' }));
    const sol = { harness: 'codex', model: 'gpt-6.2-sol' };
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agents: Object.fromEntries(AGENT_IDS.filter((id) => id !== 'helper').map((id) => [id, sol])) }));
  });

  it('changes nothing when the question is cancelled', async () => {
    show();
    fireEvent.change(select('Use one model for all'), { target: { value: 'claude|claude-haiku-5-5' } });
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(put).not.toHaveBeenCalled();
  });

  it('puts every agent back on its default after asking, also the one model of earlier versions', async () => {
    show();
    expect((screen.getByRole('button', { name: 'Reset to defaults' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    settings = { agentModel: 'claude-haiku-5-5', agents: { chat: { harness: 'codex', model: 'gpt-6-luna' } } };
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Generate scripts goes back to Sonnet 5.5, and every other agent to Opus 5.5. Conversations already started keep their model.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset to defaults' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agents: Object.fromEntries(AGENT_IDS.map((id) => [id, null])), agentModel: '' }));
  });
});

describe('Settings → Agent before MobPilot is restarted onto this version', () => {
  it('says a restart is needed, keeps the one model for every agent, and offers no Codex yet', async () => {
    harnesses = { error: { status: 404 } };
    settings = { agentModel: 'claude-sonnet-5-5' };
    show();
    expect(screen.getByRole('status').textContent).toMatch(/^Restart MobPilot to finish updating\./);
    expect(screen.queryByRole('heading', { name: 'Codex' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Kickoff model' })).toBeNull();
    // Today's model cards, which the server running now understands.
    expect(screen.getByRole('radio', { name: /^Sonnet 5\.5/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /^Opus 5\.5/ }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agentModel: 'claude-opus-5-5' }));
  });
});
