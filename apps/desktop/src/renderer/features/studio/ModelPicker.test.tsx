// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CODEX_MODELS, type AgentHarnesses, type AppSettings, type CodexModel, type Session, type StoredEvent } from '@mobpilot/shared';

let settings: Partial<AppSettings> = {};
/**
 * Like the server. The settings route merges what it gets: an agent sent as null goes back to its default. A
 * conversation's model route keeps a model of the other program for its next message (a move), and saves one of its
 * own program, calling off a move.
 */
const put = vi.fn(async (path: string, body: Record<string, unknown>) => {
  if (path !== '/settings') {
    const { handoverTo: _move, ...rest } = session;
    const on = session.harness ?? 'claude';
    return body['harness'] !== on ? { ...session, handoverTo: { harness: body['harness'], model: body['model'] } } : { ...rest, harness: on, model: body['model'] };
  }
  const agents = body['agents'] as Record<string, unknown> | undefined;
  settings = { ...settings, ...body, ...(agents ? { agents: Object.fromEntries(Object.entries({ ...settings.agents, ...agents }).filter(([, v]) => v)) } : {}) };
  return settings;
});
const post = vi.fn(async (_path: string, _body?: unknown): Promise<unknown> => ({ moved: ['s1', 's2'] }));
vi.mock('../../lib/api', () => ({ put: (p: string, b: Record<string, unknown>) => put(p, b), post: (p: string, b?: unknown) => post(p, b), get: vi.fn(), subscribe: vi.fn() }));
/** What `GET /agents/models` gave: both programs, or a 404 from a MobPilot still running from before Codex. */
let harnesses: { data?: AgentHarnesses; error?: { status: number } } = {};
vi.mock('../../lib/data', () => ({
  keys: { settings: 'settings', sessions: (id: string) => `p/${id}/ss`, agentModels: 'agents/models' },
  useSettings: () => ({ data: settings }),
  useAgentHarnesses: () => harnesses,
  isOlderApi: (e: unknown) => (e as { status?: number } | undefined)?.status === 404,
}));
vi.mock('../../lib/query', () => ({ invalidate: vi.fn() }));
const go = vi.fn();
vi.mock('../../store/app', () => ({ useApp: (pick: (s: { go: typeof go }) => unknown) => pick({ go }) }));

const { AgentModelPicker, CarryOnMenu, ModelPicker, ModelSettings, SessionModelPicker, modelGroups, modelPickerState } = await import('./ModelPicker');
const { buildTimeline } = await import('./useSession');

const known = (...ids: string[]): CodexModel[] => CODEX_MODELS.filter((m) => ids.includes(m.id));
/** Codex signed in, offering two models MobPilot knows and a newer one it has no price for. */
const CODEX: AgentHarnesses['codex'] = { ready: true, detail: 'Signed in', version: '0.177.0', models: [...known('gpt-6-luna', 'gpt-6.2-sol'), { id: 'gpt-7-nova', name: 'GPT-7 Nova' }] };
const READY: AgentHarnesses = { claude: { ready: true, detail: 'Ready', version: '2.1.335' }, codex: CODEX };
const SIGNED_OUT: AgentHarnesses = { ...READY, codex: { ready: false, detail: 'Codex is not signed in. Open a terminal and run codex login.', models: [] } };
let session: Session = { id: 's1', projectId: 'p1', title: 'Chat', mode: 'chat', status: 'done', createdAt: '', updatedAt: '' };

beforeEach(() => { settings = {}; harnesses = { data: READY }; session = { id: 's1', projectId: 'p1', title: 'Chat', mode: 'chat', status: 'done', createdAt: '', updatedAt: '' }; });
afterEach(() => { cleanup(); put.mockClear(); post.mockClear(); go.mockClear(); });

const open = (name: string | RegExp): void => { fireEvent.click(screen.getByRole('button', { name })); };
const item = (name: RegExp): HTMLElement => screen.getByRole('menuitemradio', { name });
/** The models a group of the open menu lists, by name. */
const names = (group: string): string[] => within(screen.getByRole('group', { name: group })).getAllByRole('menuitemradio')
  .map((i) => i.textContent?.match(/^(Claude Code default|Codex default|GPT-[\d.]+ [A-Z][a-z]+|[A-Z][a-z]+ \d+\.\d+)/)?.[1] ?? i.textContent ?? '');

describe('Model picker state', () => {
  it('names the chosen model, and marks when the session still runs on another one until the next message', () => {
    expect(modelPickerState('claude-opus-5-5', 'claude-opus-5-5[1m]')).toMatchObject({ label: 'Opus 5.5', pending: false });
    const s = modelPickerState('claude-opus-5-5', 'claude-sonnet-5-5');
    expect(s).toMatchObject({ label: 'Opus 5.5', pending: true });
    expect(s.title).toBe('This session runs on Sonnet 5.5. Opus 5.5 takes over with your next message.');
    // A new session has no running model yet, so nothing is pending.
    expect(modelPickerState('claude-haiku-5-5')).toMatchObject({ label: 'Haiku 5.5', pending: false });
  });

  it("shows the model Claude Code's default resolved to, once a session reports it", () => {
    expect(modelPickerState('', 'claude-sonnet-5-5')).toMatchObject({ label: 'Sonnet 5.5', pending: false });
    expect(modelPickerState('')).toMatchObject({ label: 'Default model' });
    // An alias can't be compared with what the CLI reports, so it is never marked as pending.
    expect(modelPickerState('opus', 'claude-sonnet-5-5')).toMatchObject({ label: 'Opus (newest)', pending: false });
  });
});

describe('Model picker in a conversation', () => {
  it('lists every model with its price and saves the one picked', async () => {
    settings = { agentModel: 'claude-sonnet-5-5' };
    render(<ModelPicker running="claude-sonnet-5-5" />);
    fireEvent.click(screen.getByRole('button', { name: 'Agent model: Sonnet 5.5' }));
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent?.match(/^(Haiku 5\.5|Sonnet 5\.5|Opus 5\.5|Fable 5\.2|Claude Code default)/)?.[1]))
      .toEqual(['Haiku 5.5', 'Sonnet 5.5', 'Opus 5.5', 'Fable 5.2', 'Claude Code default']);
    expect(items.filter((i) => i.getAttribute('aria-checked') === 'true').map((i) => i.textContent)).toEqual([expect.stringMatching(/^Sonnet 5\.5/)]);
    expect(items[2]!.textContent).toContain('Recommended');
    expect(items[2]!.textContent).toContain('$4 / $20');

    fireEvent.click(items[2]!);
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agentModel: 'claude-opus-5-5' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps a model ID set in Settings visible, and links there for other models', () => {
    settings = { agentModel: 'claude-opus-4-8' };
    render(<ModelPicker />);
    fireEvent.click(screen.getByRole('button', { name: 'Agent model: Opus 4.8' }));
    const checked = screen.getAllByRole('menuitemradio').filter((i) => i.getAttribute('aria-checked') === 'true');
    expect(checked.map((i) => i.textContent)).toEqual([expect.stringMatching(/^claude-opus-4-8/)]);
    fireEvent.click(screen.getByRole('button', { name: 'Use another model ID in Settings' }));
    expect(go).toHaveBeenCalledWith('settings', { settingsSection: 'agent' });
  });

  it('closes on Escape without saving', () => {
    render(<ModelPicker />);
    fireEvent.click(screen.getByRole('button', { name: 'Agent model: Default model' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });
});

describe('Settings → Agent → Model', () => {
  it('saves a model as soon as its card is picked', async () => {
    render(<ModelSettings />);
    expect(screen.getByRole('radio', { name: /Claude Code default/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /^Fable 5\.2/ }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agentModel: 'claude-fable-5-2' }));
  });

  it('takes another model ID, and refuses one the CLI could read as a flag', async () => {
    render(<ModelSettings />);
    fireEvent.click(screen.getByRole('radio', { name: /^Another model/ }));
    const input = screen.getByRole('textbox', { name: 'Model ID' });
    const use = screen.getByRole('button', { name: 'Use this model' });
    fireEvent.change(input, { target: { value: '--dangerously-skip-permissions' } });
    expect(screen.getByText(/Use letters, digits, dots and hyphens/)).toBeTruthy();
    expect((use as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: ' claude-opus-4-8 ' } });
    fireEvent.click(use);
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agentModel: 'claude-opus-4-8' }));
  });

  it('opens on the model ID already in use when it is not one of the listed models', () => {
    settings = { agentModel: 'opus' };
    render(<ModelSettings />);
    expect(screen.getByRole('radio', { name: /^Another model/ }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('textbox', { name: 'Model ID' }) as HTMLInputElement).value).toBe('opus');
  });
});

describe("Starting a session: the agent's model", () => {
  it("shows the agent's own model, Codex's models with their prices, and changes only that agent", async () => {
    render(<AgentModelPicker agent="generate" />);
    open('Generate scripts model: Sonnet 5.5');
    expect(names('Claude Code')).toEqual(['Haiku 5.5', 'Sonnet 5.5', 'Opus 5.5', 'Fable 5.2', 'Claude Code default']);
    expect(names('Codex')).toEqual(['GPT-6 Luna', 'GPT-6.2 Sol', 'GPT-7 Nova', 'Codex default']);
    // The agent's default is marked, and is the one checked.
    expect(item(/^Sonnet 5\.5\s*Default/).getAttribute('aria-checked')).toBe('true');
    expect(item(/^GPT-6\.2 Sol/).textContent).toContain('$2 / $10');
    // A model Codex offers that MobPilot has no price for: said, never shown as free.
    expect(item(/^GPT-7 Nova/).textContent).toContain('MobPilot has no price for it yet');
    expect(item(/^GPT-7 Nova/).textContent).not.toContain('$');

    fireEvent.click(item(/^GPT-6\.2 Sol/));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agents: { generate: { harness: 'codex', model: 'gpt-6.2-sol' } } }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it("saves an agent's own default as no choice, so it follows the default, but not over the one model of earlier versions", async () => {
    settings = { agents: { kickoff: { harness: 'codex', model: 'gpt-6.2-sol' } } };
    const { rerender } = render(<AgentModelPicker agent="kickoff" />);
    open('Kickoff model: GPT-6.2 Sol');
    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(put).toHaveBeenLastCalledWith('/settings', { agents: { kickoff: null } }));

    // Earlier versions had one model for every agent: Opus is then a choice of its own.
    settings = { agentModel: 'claude-sonnet-5-5' };
    rerender(<AgentModelPicker agent="kickoff" />);
    open('Kickoff model: Sonnet 5.5');
    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(put).toHaveBeenLastCalledWith('/settings', { agents: { kickoff: { harness: 'claude', model: 'claude-opus-5-5' } } }));
  });

  it('offers helpers Claude models only', () => {
    render(<AgentModelPicker agent="helper" />);
    open('Helpers model: Opus 5.5');
    expect(screen.queryByRole('group', { name: 'Codex' })).toBeNull();
    expect(screen.queryByRole('menuitemradio', { name: /^GPT/ })).toBeNull();
  });

  it("warns when the agent runs on Codex and Codex can't run agents now, and still shows its model", () => {
    harnesses = { data: SIGNED_OUT };
    settings = { agents: { chat: { harness: 'codex', model: 'gpt-6.2-sol' } } };
    render(<AgentModelPicker agent="chat" />);
    const button = screen.getByRole('button', { name: 'Chat model: GPT-6.2 Sol' });
    expect(button.getAttribute('title')).toBe("Chat runs on Codex, which can't run agents now: Codex is not signed in. Open a terminal and run codex login.");
    fireEvent.click(button);
    const codex = screen.getByRole('group', { name: 'Codex' });
    expect(codex.textContent).toContain('Codex is not signed in.');
    // Nothing to pick while Codex is signed out, but the model chosen stays listed and checked.
    expect(names('Codex')).toEqual(['GPT-6.2 Sol']);
    expect(item(/^GPT-6\.2 Sol/).getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the one model for every agent until MobPilot is restarted onto this version', async () => {
    harnesses = { error: { status: 404 } };
    settings = { agentModel: 'claude-sonnet-5-5' };
    render(<AgentModelPicker agent="kickoff" prefix="Model" />);
    open('Agent model: Sonnet 5.5');
    expect(screen.queryByRole('menuitemradio', { name: /^GPT/ })).toBeNull();
    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agentModel: 'claude-opus-5-5' }));
  });
});

describe("A conversation's own model", () => {
  /** What choosing a model of the other program says it does. */
  const MOVES = /Moves this conversation to/;

  it("lists both programs, says what a model of the other one does, and moves only this conversation from its next message", async () => {
    session = { ...session, harness: 'codex', model: 'gpt-6.2-sol' };
    render(<SessionModelPicker projectId="p1" session={session} running="gpt-6.2-sol" />);
    open('Conversation model: GPT-6.2 Sol');
    expect(names('Claude Code')).toEqual(['Haiku 5.5', 'Sonnet 5.5', 'Opus 5.5', 'Fable 5.2', 'Claude Code default']);
    expect(names('Codex')).toEqual(['GPT-6 Luna', 'GPT-6.2 Sol', 'GPT-7 Nova', 'Codex default']);
    expect(item(/^Opus 5\.5/).textContent).toContain('Moves this conversation to Claude Code: Opus 5.5 gets a summary of it so far and can look up the rest.');
    expect(item(/^Claude Code default/).textContent).toContain('Moves this conversation to Claude Code: its default model gets a summary of it so far and can look up the rest.');
    // A model of its own program just takes over: it has the whole conversation.
    for (const own of within(screen.getByRole('group', { name: 'Codex' })).getAllByRole('menuitemradio')) expect(own.textContent).not.toMatch(MOVES);
    expect(screen.getByRole('menu').textContent).toContain('A model of the other program carries it on in a new conversation there, from a summary of this one, and can look up the rest.');

    fireEvent.click(item(/^GPT-6 Luna/));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/projects/p1/sessions/s1/model', { model: 'gpt-6-luna', harness: 'codex' }));
    // Settings are not touched: other conversations and new ones keep theirs.
    expect(put).not.toHaveBeenCalledWith('/settings', expect.anything());
    const button = await screen.findByRole('button', { name: 'Conversation model: GPT-6 Luna' });
    expect(button.getAttribute('title')).toBe('This conversation runs on GPT-6.2 Sol. GPT-6 Luna takes over with your next message.');
  });

  it('moves a conversation to the other program with its next message, from a summary', async () => {
    session = { ...session, harness: 'codex', model: 'gpt-6.2-sol' };
    render(<SessionModelPicker projectId="p1" session={session} running="gpt-6.2-sol" />);
    open('Conversation model: GPT-6.2 Sol');
    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/projects/p1/sessions/s1/model', { model: 'claude-opus-5-5', harness: 'claude' }));
    const button = await screen.findByRole('button', { name: 'Conversation model: Opus 5.5' });
    expect(button.getAttribute('title')).toBe('This conversation runs on GPT-6.2 Sol on Codex. Opus 5.5 on Claude Code takes it over with your next message, from a summary.');
  });

  it('shows a move still waiting for the next message after a reload, and calls it off when its own program is picked again', async () => {
    session = { ...session, harness: 'codex', model: 'gpt-6.2-sol', handoverTo: { harness: 'claude', model: 'claude-opus-5-5' } };
    render(<SessionModelPicker projectId="p1" session={session} running="gpt-6.2-sol" />);
    const button = screen.getByRole('button', { name: 'Conversation model: Opus 5.5' });
    expect(button.getAttribute('title')).toBe('This conversation runs on GPT-6.2 Sol on Codex. Opus 5.5 on Claude Code takes it over with your next message, from a summary.');
    fireEvent.click(button);
    expect(screen.getAllByRole('menuitemradio').filter((i) => i.getAttribute('aria-checked') === 'true').map((i) => i.textContent)).toEqual([expect.stringMatching(/^Opus 5\.5/)]);

    fireEvent.click(item(/^GPT-6\.2 Sol/));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/projects/p1/sessions/s1/model', { model: 'gpt-6.2-sol', harness: 'codex' }));
    const back = await screen.findByRole('button', { name: 'Conversation model: GPT-6.2 Sol' });
    expect(back.getAttribute('title')).toBe('This conversation runs on GPT-6.2 Sol, with Codex. Click to choose another.');
  });

  it("keeps a conversation from before models were saved on Claude Code, on its agent's model", () => {
    session = { ...session, mode: 'kickoff', harness: undefined, model: undefined };
    settings = { agents: { kickoff: { harness: 'codex', model: 'gpt-6.2-sol' } } };
    render(<SessionModelPicker projectId="p1" session={session} />);
    open('Conversation model: Opus 5.5');
    expect(item(/^Opus 5\.5/).getAttribute('aria-checked')).toBe('true');
    // It runs on Claude Code, so Codex's models are the ones that move it.
    expect(item(/^GPT-6\.2 Sol/).textContent).toMatch(MOVES);
    expect(item(/^Sonnet 5\.5/).textContent).not.toMatch(MOVES);
  });

  it("lists Codex's models in a Codex conversation while Codex is signed out, and moving it to Claude Code stays open", () => {
    harnesses = { data: SIGNED_OUT };
    session = { ...session, harness: 'codex', model: 'gpt-6.2-sol' };
    render(<SessionModelPicker projectId="p1" session={session} />);
    open('Conversation model: GPT-6.2 Sol');
    expect(names('Codex')).toEqual([...CODEX_MODELS.map((m) => m.name), 'Codex default']);
    expect(within(screen.getByRole('group', { name: 'Codex' })).getByText(/^Codex is not signed in/)).toBeTruthy();
    expect(item(/^Opus 5\.5/).textContent).toMatch(MOVES);
  });

  it('changes the one model for every agent until MobPilot is restarted onto this version', async () => {
    harnesses = { error: { status: 404 } };
    render(<SessionModelPicker projectId="p1" session={session} running="claude-sonnet-5-5" />);
    open('Agent model: Sonnet 5.5');
    fireEvent.click(item(/^Haiku 5\.5/));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/settings', { agentModel: 'claude-haiku-5-5' }));
  });
});

describe('Carrying on after a stop no account could carry on from', () => {
  const stopped = (): Session => ({ ...session, harness: 'codex', model: 'gpt-6.2-sol' });

  it("lists the other program's models first, ticks none, and carries this conversation on now with the one picked", async () => {
    render(<CarryOnMenu projectId="p1" session={stopped()} />);
    open('Carry on with another model');
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Claude Code', 'Codex']);
    expect(screen.getAllByRole('menuitemradio').filter((i) => i.getAttribute('aria-checked') === 'true')).toEqual([]);
    expect(item(/^Opus 5\.5/).textContent).toContain('Moves this conversation to Claude Code: Opus 5.5 gets a summary of it so far and can look up the rest.');

    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/p1/sessions/s1/carry-on', { model: 'claude-opus-5-5', harness: 'claude' }));
    expect(put).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it("lists Codex's models first for a Claude Code conversation", () => {
    render(<CarryOnMenu projectId="p1" session={{ ...session, harness: 'claude', model: 'claude-opus-5-5' }} />);
    open('Carry on with another model');
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Codex', 'Claude Code']);
    expect(item(/^GPT-6\.2 Sol/).textContent).toContain('Moves this conversation to Codex: GPT-6.2 Sol gets a summary of it so far and can look up the rest.');
    expect(item(/^Sonnet 5\.5/).textContent).not.toMatch(/Moves this conversation/);
  });

  it('can carry on with another model of the same program too', async () => {
    render(<CarryOnMenu projectId="p1" session={stopped()} />);
    open('Carry on with another model');
    fireEvent.click(item(/^GPT-6\.2 Sol/));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/p1/sessions/s1/carry-on', { model: 'gpt-6.2-sol', harness: 'codex' }));
  });

  it("moves the whole run from its lead, every agent of it that stopped", async () => {
    render(<CarryOnMenu projectId="p1" session={{ ...stopped(), role: 'lead', parentId: 'team_1' }} />);
    open('Move the whole run');
    expect(screen.getByRole('menu', { name: 'Model for the agents that stopped' })).toBeTruthy();
    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/orchestrator/teams/p1/team_1/move', { model: 'claude-opus-5-5', harness: 'claude' }));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a member of a run carries on its own conversation only', async () => {
    render(<CarryOnMenu projectId="p1" session={{ ...stopped(), role: 'member', parentId: 'team_1' }} />);
    open('Carry on with another model');
    fireEvent.click(item(/^Opus 5\.5/));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/p1/sessions/s1/carry-on', { model: 'claude-opus-5-5', harness: 'claude' }));
  });
});

describe('The models a menu offers', () => {
  it("lists Codex's models only while Codex can run agents, a Codex conversation's always, and the current choice always", () => {
    const codexOf = (g: ReturnType<typeof modelGroups>) => g.find((x) => x.harness === 'codex');
    expect(codexOf(modelGroups({ codex: SIGNED_OUT.codex }))).toMatchObject({ options: [], problem: expect.stringMatching(/^Codex is not signed in/) });
    expect(codexOf(modelGroups({ codex: SIGNED_OUT.codex, current: { harness: 'codex', model: 'gpt-6-luna' } }))!.options.map((o) => o.name)).toEqual(['GPT-6 Luna']);
    expect(codexOf(modelGroups({ codex: SIGNED_OUT.codex, only: 'codex' }))!.options.map((o) => o.choice.model)).toEqual([...CODEX_MODELS.map((m) => m.id), '']);
    expect(modelGroups({ agent: 'helper', codex: CODEX }).map((g) => g.harness)).toEqual(['claude']);
    // A model ID typed in Settings stays listed, by its short name.
    const claude = modelGroups({ current: { harness: 'claude', model: 'claude-opus-4-8' } })[0]!;
    expect(claude.options.at(-1)).toMatchObject({ name: 'Opus 4.8', choice: { harness: 'claude', model: 'claude-opus-4-8' } });
  });
});

describe('Conversation timeline', () => {
  const ev = (seq: number, e: Record<string, unknown>) => ({ seq, ts: '2026-12-10T05:00:00.000Z', ...e }) as unknown as StoredEvent;
  it('marks where the agent moved to another model, and only there', () => {
    const t = buildTimeline([
      ev(0, { kind: 'init', claudeSessionId: 'c1', model: 'claude-sonnet-5-5' }),
      ev(1, { kind: 'result', isError: false, summary: 'ok' }),
      // Resumed on the same model (the process had ended): no line.
      ev(2, { kind: 'init', claudeSessionId: 'c1', model: 'claude-sonnet-5-5' }),
      ev(3, { kind: 'init', claudeSessionId: 'c1', model: 'claude-opus-5-5' }),
      ev(4, { kind: 'init', claudeSessionId: 'c1', model: 'claude-opus-5-5[1m]' }),
    ]);
    expect(t.items.filter((i) => i.t === 'model')).toEqual([{ t: 'model', key: '3', model: 'claude-opus-5-5' }]);
    expect(t.model).toBe('claude-opus-5-5[1m]');
  });
});
