// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { StoredEvent } from '@mobpilot/shared';

// The session as GET /sessions/:id returns it at the start of a run: running, and no status event yet.
const detail = {
  session: { id: 'ses_1', projectId: 'prj_1', title: 'Retest 2 bugs', mode: 'retest', status: 'running', live: true, passId: 'pass_1', createdAt: '', updatedAt: '' },
  events: [{ kind: 'user', text: 'Retest these bugs', seq: 0, ts: '2026-12-07T06:31:28.000Z' }] as StoredEvent[],
  pending: [],
};
let push: ((e: StoredEvent) => void) | undefined;
/** What else the stored session holds, for one test. */
let saved: Record<string, unknown> = {};
vi.mock('../../lib/api', () => ({
  get: vi.fn(async () => ({ ...detail, session: { ...detail.session, ...saved } })),
  subscribe: vi.fn((_path: string, on: (e: StoredEvent) => void) => { push = on; return () => { push = undefined; }; }),
}));
vi.mock('../../lib/query', () => ({ invalidate: vi.fn() }));
vi.mock('../../lib/data', () => ({ keys: { sessions: (id: string) => `p/${id}/ss`, summary: (id: string) => `p/${id}/s` } }));

const { useSession, buildTimeline, createTimeline } = await import('./useSession');
const { invalidate } = await import('../../lib/query');

function Probe() {
  const s = useSession('prj_1', 'ses_1');
  return <span data-testid="status">{s.session ? String(s.status) : 'loading'}</span>;
}

/** The program and model the conversation runs on, and whether a move waits for its next message. */
function Program() {
  const s = useSession('prj_1', 'ses_1');
  if (!s.session) return <span data-testid="program">loading</span>;
  return <span data-testid="program">{[s.session.harness ?? 'claude', s.session.model, s.session.handoverTo && 'moving'].filter(Boolean).join(' ')}</span>;
}

afterEach(() => { cleanup(); push = undefined; saved = {}; });

describe('useSession status', () => {
  it('is the stored status during the first turn, before any status event', async () => {
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('running'));
  });

  it('follows the status events once they come', async () => {
    render(<Probe />);
    await waitFor(() => expect(push).toBeDefined());
    await act(async () => { push!({ kind: 'status', status: 'done', seq: 1, ts: '2026-12-07T06:32:45.000Z' } as StoredEvent); await new Promise((r) => setTimeout(r, 40)); });
    expect(screen.getByTestId('status').textContent).toBe('done');
  });
});

describe('the screen the agent works on', () => {
  it('moves the Studio to the browser tab a web tool names, and back to the phone for a phone tool', async () => {
    const { useStudio } = await import('./state');
    useStudio.setState({ surface: 'app', webTab: undefined });
    render(<Probe />);
    await waitFor(() => expect(push).toBeDefined());
    const use = (seq: number, toolName: string, input: unknown) => ({ kind: 'tool_use', toolUseId: `t${seq}`, toolName, input, seq, ts: '' }) as StoredEvent;
    await act(async () => { push!(use(1, 'mcp__mobpilot__web_act', { action: 'click', target: 'Approve', tab: 'admin-panel' })); });
    expect(useStudio.getState()).toMatchObject({ surface: 'web', webTab: 'admin-panel' });
    // A screenshot that names a tab is of the browser, even without on:"web".
    await act(async () => { push!(use(2, 'mcp__mobpilot__screenshot', { tab: 'Web app' })); });
    expect(useStudio.getState()).toMatchObject({ surface: 'web', webTab: 'Web app' });
    await act(async () => { push!(use(3, 'mcp__mobpilot__tap', { text: 'Orders' })); });
    expect(useStudio.getState()).toMatchObject({ surface: 'app', webTab: 'Web app' });
  });

  it('reads the screen and the tab from a tool call', async () => {
    const { toolSurface, toolTab } = await import('./useSession');
    expect(toolSurface('mcp__mobpilot__web_snapshot', {})).toBe('web');
    expect(toolSurface('mcp__mobpilot__get_logs', { on: 'app', tab: 'web-app' })).toBe('app');
    expect(toolTab('mcp__mobpilot__get_logs', { on: 'app', tab: 'web-app' })).toBeUndefined();
    expect(toolTab('mcp__mobpilot__web_goto', { url: '/orders', tab: ' admin-panel ' })).toBe('admin-panel');
    expect(toolTab('mcp__mobpilot__web_goto', { url: '/orders', tab: '' })).toBeUndefined();
    expect(toolTab('mcp__mobpilot__tap', { text: 'OK' })).toBeUndefined();
  });
});

describe('session usage', () => {
  const ev = (seq: number, e: Record<string, unknown>) => ({ kind: 'result', isError: false, summary: '', seq, ts: '', ...e }) as StoredEvent;

  it("adds up each turn's own tokens and cost, never the CLI's running total", () => {
    const t = buildTimeline([
      ev(0, { costUsd: 28.4, turnCostUsd: 28.4, tokens: { input: 100, output: 2000, cacheRead: 300_000, cacheWrite: 50_000 } }),
      ev(1, { costUsd: 42.36, turnCostUsd: 13.96, tokens: { input: 30, output: 600, cacheRead: 220_000, cacheWrite: 11_000 } }),
    ]);
    expect(t.usage).toMatchObject({ tokens: { input: 130, output: 2600, cacheRead: 520_000, cacheWrite: 61_000 }, turns: 2, uncounted: 0 });
    expect(t.usage!.costUsd).toBeCloseTo(42.36, 6);
    expect(t.items[1]).toMatchObject({ t: 'result', turnCostUsd: 13.96, tokens: { output: 600 } });
    expect(t.items[1]).not.toHaveProperty('costUsd');
  });

  it('says how many older turns are missing, and gives no total when none were counted', () => {
    const old = ev(0, { costUsd: 168.52 });
    expect(buildTimeline([old]).usage).toBeUndefined();
    expect(buildTimeline([old, ev(1, { turnCostUsd: 0.5, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } })]).usage)
      .toMatchObject({ costUsd: 0.5, turns: 1, uncounted: 1 });
  });
});

describe('helpers (Claude Code sub-agents)', () => {
  const at = (seq: number, e: Record<string, unknown>) => ({ seq, ts: '2026-12-11T07:35:32.000Z', ...e }) as StoredEvent;
  const events = [
    at(0, { kind: 'tool_use', toolUseId: 'ag1', toolName: 'Agent', input: { description: 'Read the release notes', subagent_type: 'general-purpose' } }),
    at(1, { kind: 'helper', id: 'ag1', status: 'running', background: true }),
    at(2, { kind: 'tool_result', toolUseId: 'ag1', isError: false, text: 'Async agent launched successfully.' }),
    at(3, { kind: 'tool_use', toolUseId: 'r1', toolName: 'Read', input: { file_path: 'notes.md' }, parentToolUseId: 'ag1' }),
    at(4, { kind: 'tool_result', toolUseId: 'r1', isError: false, text: 'Release 2.3', parentToolUseId: 'ag1' }),
    at(5, { kind: 'text', text: 'Three changes.', parentToolUseId: 'ag1' }),
    at(6, { kind: 'todos', todos: [{ content: 'helper task', status: 'pending' }], parentToolUseId: 'ag1' }),
    at(7, { kind: 'text', text: 'While it reads, I open the admin panel.' }),
  ];

  it("should keep a helper's steps inside its card, not in the conversation", () => {
    const { items, todos } = buildTimeline(events);

    expect(items.map((i) => i.t)).toEqual(['tool', 'text']);
    const card = items[0] as Extract<(typeof items)[number], { t: 'tool' }>;
    expect(card.helper).toMatchObject({ status: 'running', background: true, description: 'Read the release notes', type: 'general-purpose' });
    expect(card.helper!.steps.map((s) => s.t)).toEqual(['tool', 'text']);
    // The helper's own task list never replaces the agent's.
    expect(todos).toEqual([]);
  });

  it('should end a background helper with its own event, not its "launched" answer', () => {
    const { items } = buildTimeline([...events, at(8, { kind: 'helper', id: 'ag1', status: 'done', summary: 'Login, members, reports' }), at(9, { kind: 'helper', id: 'ag1', status: 'running', summary: 'late progress' })]);

    expect((items[0] as Extract<(typeof items)[number], { t: 'tool' }>).helper).toMatchObject({ status: 'done', summary: 'late progress' });
  });
});

describe('a growing session', () => {
  const at = (seq: number, e: Record<string, unknown>) => ({ seq, ts: '', ...e }) as StoredEvent;
  const tap = (n: number) => at(n, { kind: 'tool_use', toolUseId: `t${n}`, toolName: 'mcp__mobpilot__tap', input: {} });

  it('should replace only the row an event changes, so the other rows are not drawn again', () => {
    const log = createTimeline();
    log.add([tap(1), tap(2), at(3, { kind: 'text', text: 'Looking' })]);
    const before = log.view();

    log.add([at(4, { kind: 'tool_result', toolUseId: 't2', isError: false, text: 'ok' })]);
    const after = log.view();

    expect(after.items[0]).toBe(before.items[0]);
    expect(after.items[2]).toBe(before.items[2]);
    expect(after.items[1]).not.toBe(before.items[1]);
    expect(after.items[1]).toMatchObject({ result: { text: 'ok' } });
    // What was already on screen keeps its content until it is redrawn.
    expect(before.items[1]).not.toHaveProperty('result');
    expect(after.todos).toBe(before.todos);
  });

  it("should replace a helper's card when one of its steps changes", () => {
    const log = createTimeline();
    log.add([
      at(0, { kind: 'tool_use', toolUseId: 'ag1', toolName: 'Agent', input: {} }), tap(1),
      at(2, { kind: 'tool_use', toolUseId: 'r1', toolName: 'Read', input: {}, parentToolUseId: 'ag1' }),
    ]);
    const before = log.view();

    log.add([at(3, { kind: 'tool_result', toolUseId: 'r1', isError: false, text: 'notes', parentToolUseId: 'ag1' })]);
    const after = log.view();

    expect(after.items[0]).not.toBe(before.items[0]);
    expect(after.items[0]).toMatchObject({ helper: { status: 'running', steps: [{ result: { text: 'notes' } }] } });
    expect(after.items[1]).toBe(before.items[1]);
  });
});

describe('a conversation that moves to another program', () => {
  const at = (seq: number, e: Record<string, unknown>) => ({ seq, ts: '', ...e }) as StoredEvent;
  const GPT = { harness: 'codex', model: 'gpt-6.1-sol' };
  const OPUS = { harness: 'claude', model: 'claude-opus-5-5' };

  it('should show a move as one line: the old model writing its note, then where it moved, in the same place', () => {
    const log = createTimeline();
    log.add([
      at(0, { kind: 'init', claudeSessionId: 'th_1', model: 'gpt-6.1-sol' }),
      at(1, { kind: 'user', text: 'Carry on with the members page' }),
      at(2, { kind: 'handover', from: GPT, to: OPUS, why: 'chosen', pending: true }),
    ]);
    const before = log.view();
    expect(before.items.at(-1)).toEqual({ t: 'handover', key: '2', from: GPT, to: OPUS, why: 'chosen', pending: true });

    log.add([
      // The note's own turn ends, then the move is done and the new program reports its model.
      at(3, { kind: 'result', isError: false, summary: '' }),
      at(4, { kind: 'handover', from: GPT, to: OPUS, why: 'chosen', tokens: 22_000, note: true, brief: 1 }),
      at(5, { kind: 'init', claudeSessionId: 'c_1', model: 'claude-opus-5-5' }),
      at(6, { kind: 'text', text: 'Carrying on with the members page.' }),
    ]);
    const after = log.view();
    expect(after.items.map((i) => i.t)).toEqual(['user', 'handover', 'result', 'text']);
    expect(after.items[1]).toEqual({ t: 'handover', key: '2', from: GPT, to: OPUS, why: 'chosen', tokens: 22_000, note: true, brief: 1 });
    expect(after.items[0]).toBe(before.items[0]);
    // No second line saying the agent now runs on Opus: the move's line says so.
    expect(after.model).toBe('claude-opus-5-5');
  });

  it('should add a move that needed no note as its own line, and still show a later change of model', () => {
    const t = buildTimeline([
      at(0, { kind: 'init', claudeSessionId: 'th_1', model: 'gpt-6.1-sol' }),
      at(1, { kind: 'account', from: 'Personal', why: 'limit', what: '5-hour limit' }),
      at(2, { kind: 'result', isError: true, summary: 'Usage limit reached' }),
      at(3, { kind: 'user', text: 'Carry on from where you stopped.' }),
      at(4, { kind: 'handover', from: GPT, to: OPUS, why: 'limit', tokens: 18_000, brief: 1 }),
      at(5, { kind: 'init', claudeSessionId: 'c_1', model: 'claude-opus-5-5' }),
      at(6, { kind: 'init', claudeSessionId: 'c_1', model: 'claude-sonnet-5-5' }),
    ]);
    expect(t.items.map((i) => i.t)).toEqual(['account', 'result', 'user', 'handover', 'model']);
    expect(t.items[3]).toEqual({ t: 'handover', key: '4', from: GPT, to: OPUS, why: 'limit', tokens: 18_000, brief: 1 });
    expect(t.items[4]).toEqual({ t: 'model', key: '6', model: 'claude-sonnet-5-5' });
  });

  it("should not take the old program's model for the running one once the move is done", () => {
    const t = buildTimeline([
      at(0, { kind: 'init', claudeSessionId: 'th_1', model: 'gpt-6.1-sol' }),
      at(1, { kind: 'handover', from: GPT, to: OPUS, why: 'limit', brief: 1 }),
    ]);
    expect(t.model).toBeUndefined();
  });

  it('should note where the conversation was shrunk to fit the context window', () => {
    const t = buildTimeline([
      at(0, { kind: 'compacted', before: 1_100_000, after: 31_000 }),
      at(1, { kind: 'compacted', auto: true }),
    ]);
    expect(t.items).toEqual([{ t: 'compacted', key: '0', before: 1_100_000, after: 31_000 }, { t: 'compacted', key: '1', auto: true }]);
  });

  it('should run on its new program and model once the move is done, not while the old model writes its note', async () => {
    saved = { harness: 'codex', model: 'gpt-6.1-sol', handoverTo: OPUS };
    vi.mocked(invalidate).mockClear();
    render(<Program />);
    await waitFor(() => expect(screen.getByTestId('program').textContent).toBe('codex gpt-6.1-sol moving'));
    await waitFor(() => expect(push).toBeDefined());

    await act(async () => { push!(at(1, { kind: 'handover', from: GPT, to: OPUS, why: 'chosen', pending: true })); await new Promise((r) => setTimeout(r, 40)); });
    expect(screen.getByTestId('program').textContent).toBe('codex gpt-6.1-sol moving');
    expect(invalidate).not.toHaveBeenCalled();

    await act(async () => { push!(at(2, { kind: 'handover', from: GPT, to: OPUS, why: 'chosen', tokens: 22_000, note: true, brief: 1 })); await new Promise((r) => setTimeout(r, 40)); });
    expect(screen.getByTestId('program').textContent).toBe('claude claude-opus-5-5');
    expect(invalidate).toHaveBeenCalledWith('p/prj_1/ss');
  });
});
