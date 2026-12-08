// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const post = vi.fn(async (path: string, _b?: unknown) => (path.endsWith('/docs') ? { id: 'doc_1', name: 'SOW.pdf' } : { delivered: true }));
const del = vi.fn(async (..._a: unknown[]) => ({}));
vi.mock('../../lib/api', () => ({ post: (p: string, b?: unknown) => post(p, b), del: (...a: unknown[]) => del(...a), fileToBase64: async () => 'QUJD' }));
vi.mock('../../lib/data', () => ({ keys: { docs: (id: string) => `p/${id}/docs` } }));
// Voice input: the recorder is faked; stop() resolves with what Whisper wrote for the whole recording.
type Hooks = { onLevel?: (l: number) => void; onLimit?: () => void };
let hooks: Hooks = {};
let finish: (text: string) => void = () => {};
const stopRec = vi.fn(() => new Promise<string>((r) => { finish = r; }));
const cancelRec = vi.fn();
const startRecording = vi.fn(async (h: Hooks) => { hooks = h; return { stop: stopRec, cancel: cancelRec }; });
vi.mock('../../lib/voice', () => ({ startRecording: (h: Hooks) => startRecording(h), voiceError: (e: Error) => e.message }));

const { Composer, attachProblem, composeMessage } = await import('./Composer');
const box = () => screen.getByRole('textbox', { name: 'Message to the agent' }) as HTMLTextAreaElement;
const sendButton = () => screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
const pdf = new File(['%PDF'], 'SOW.pdf', { type: 'application/pdf' });

afterEach(() => { cleanup(); post.mockClear(); del.mockClear(); (window as { mobpilot?: unknown }).mobpilot = undefined; });

describe('Composer', () => {
  it('words the message so the agent finds the attached documents', () => {
    expect(composeMessage('Use the new flow', [])).toBe('Use the new flow');
    expect(composeMessage('Use the new flow', ['SOW.pdf'])).toMatch(/^Use the new flow\n\nAttached document: "SOW.pdf"\. It is saved in the project documents; get_context/);
    expect(composeMessage('', ['a.pdf', 'b.docx'])).toMatch(/^Please read the attached documents and use them\. Attached documents: "a.pdf", "b.docx"\./);
    expect(attachProblem({ name: 'run.exe', size: 10 })).toMatch(/use \.pdf/);
    expect(attachProblem({ name: 'big.pdf', size: 500 * 1024 * 1024 })).toMatch(/over/);
    expect(attachProblem({ name: 'ok.PDF', size: 10 })).toBeNull();
  });

  it('uploads an attached file to the project documents and mentions it in the message', async () => {
    render(<Composer projectId="prj_1" sessionId="s1" status="running" />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [pdf] } });
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/prj_1/docs', { name: 'SOW.pdf', mime: 'application/pdf', base64: 'QUJD' }));
    expect(await screen.findByText('SOW.pdf')).toBeTruthy();
    fireEvent.change(box(), { target: { value: 'Write cases from this' } });
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/projects/prj_1/sessions/s1/messages', { text: expect.stringContaining('Attached document: "SOW.pdf"') }));
    await waitFor(() => expect(screen.queryByText('SOW.pdf')).toBeNull());
  });

  it('removes the uploaded document when the attachment is removed before sending', async () => {
    render(<Composer projectId="prj_1" sessionId="s1" />);
    fireEvent.drop(screen.getByRole('group', { name: 'Agent message' }), { dataTransfer: { files: [pdf], types: ['Files'] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove SOW.pdf' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/projects/prj_1/docs/doc_1'));
  });

  it('rejects files the agent cannot read', () => {
    render(<Composer projectId="prj_1" sessionId="s1" />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'tool.exe')] } });
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByText('tool.exe')).toBeNull();
  });

  it('records until the second click, then adds the exact text of everything said after what was typed', async () => {
    (window as { mobpilot?: unknown }).mobpilot = { platform: 'win32' };
    (globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
    render(<Composer projectId="prj_1" sessionId="s1" />);
    fireEvent.change(box(), { target: { value: 'Please' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Voice input' })); });
    expect(screen.getByText(/Recording 0:00 · speak, then click the mic to get the text/)).toBeTruthy();
    act(() => hooks.onLevel?.(0.6));
    // Nothing is written while recording: the text comes once, at the end.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop and get the text' })); });
    expect(stopRec).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Turning your speech into text…')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Voice input' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { finish('add negative test cases for the OTP screen, then rerun the login module.'); });
    expect(box().value).toBe('Please add negative test cases for the OTP screen, then rerun the login module.');
    expect(sendButton().disabled).toBe(false);
  });

  it('throws the recording away on Esc', async () => {
    (window as { mobpilot?: unknown }).mobpilot = { platform: 'win32' };
    (globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
    render(<Composer projectId="prj_1" sessionId="s1" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Voice input' })); });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(cancelRec).toHaveBeenCalled();
    expect(box().value).toBe('');
    expect(screen.getByRole('button', { name: 'Voice input' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('explains a microphone problem in words', async () => {
    (window as { mobpilot?: unknown }).mobpilot = { platform: 'win32' };
    (globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
    startRecording.mockRejectedValueOnce(new Error('No microphone found.'));
    render(<Composer projectId="prj_1" sessionId="s1" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Voice input' })); });
    expect(screen.getByRole('button', { name: 'Voice input' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('has no microphone button off Windows', () => {
    render(<Composer projectId="prj_1" sessionId="s1" />);
    expect(screen.queryByRole('button', { name: 'Voice input' })).toBeNull();
  });
});
