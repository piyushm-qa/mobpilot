import { useEffect, useRef, useState, useCallback } from 'react';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import { BASE, api } from '../api';
import { useDevicesStore } from '../store/devices';
import { useAgentStore } from '../store/agent';
import { Page, Card, Button, Badge } from '../ui';

// ─── Tool-call timeline entry ───────────────────────────────────────────────

interface ToolEntry {
  id: number;
  toolName: string;
  input: unknown;
  status: 'pending' | 'succeeded' | 'failed';
  result?: string;
}

// ─── Chat event renderer ─────────────────────────────────────────────────────

function EventBubble({ event }: { event: AgentEvent }): JSX.Element | null {
  switch (event.kind) {
    case 'init':
      return (
        <div className="text-center py-1">
          <span className="rounded-full bg-slate-700 px-3 py-0.5 text-xs text-slate-400">
            Session started · {event.sessionId.slice(0, 8)}
          </span>
        </div>
      );
    case 'text':
      return (
        <div className="flex gap-2 my-1">
          <span className="text-base leading-none pt-0.5">&#x1F916;</span>
          <div className="rounded-lg bg-slate-700 px-3 py-2 text-sm text-slate-100 whitespace-pre-wrap max-w-full">
            {event.text}
          </div>
        </div>
      );
    case 'tool_use':
      return (
        <div className="my-1">
          <details className="rounded border border-indigo-700/60 bg-indigo-950/40 px-3 py-2">
            <summary className="cursor-pointer text-xs text-indigo-300 select-none">
              &#x1F527; {event.toolName}
            </summary>
            <pre className="mt-2 overflow-auto text-xs text-slate-300 max-h-32">
              {JSON.stringify(event.input, null, 2)}
            </pre>
          </details>
        </div>
      );
    case 'tool_result':
      return (
        <div className="my-1 rounded border border-emerald-700/60 bg-emerald-950/30 px-3 py-2">
          <span className="text-xs text-emerald-400">
            {event.isError ? '✗ tool error' : '✓ result'}
          </span>
          {event.text && (
            <p className="mt-1 text-xs text-slate-300 whitespace-pre-wrap max-h-24 overflow-auto">
              {event.text}
            </p>
          )}
        </div>
      );
    case 'result':
      return (
        <div className="flex items-center gap-2 py-2">
          <Badge status={event.isError ? 'failed' : 'passed'} />
          <span className="text-sm text-slate-200">{event.summary}</span>
        </div>
      );
    default:
      return null;
  }
}

// ─── Main view ───────────────────────────────────────────────────────────────

export function AgentView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');
  const { events, running, deviceId, setDeviceId, addEvent, reset, setRunning } = useAgentStore();

  const [goal, setGoal] = useState('');
  const [error, setError] = useState('');
  const [tools, setTools] = useState<ToolEntry[]>([]);
  const [screenshotSrc, setScreenshotSrc] = useState('');
  const [screenshotTick, setScreenshotTick] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const screenshotTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const toolCounter = useRef(0);

  const activeDeviceId = deviceId || connectedDevices[0]?.id || '';

  // Auto-scroll transcript
  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' });
  }, [events]);

  // Refresh screenshot every 1.5s while running
  useEffect(() => {
    if (running && activeDeviceId) {
      setScreenshotSrc(`${api.screenshotUrl(activeDeviceId)}?t=${Date.now()}`);
      screenshotTimer.current = setInterval(() => {
        setScreenshotTick((t) => t + 1);
      }, 1500);
    } else {
      if (screenshotTimer.current) clearInterval(screenshotTimer.current);
    }
    return () => {
      if (screenshotTimer.current) clearInterval(screenshotTimer.current);
    };
  }, [running, activeDeviceId]);

  useEffect(() => {
    if (running && activeDeviceId) {
      setScreenshotSrc(`${api.screenshotUrl(activeDeviceId)}?t=${Date.now()}`);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenshotTick]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    setRunning(false);
  }, [setRunning]);

  const handleRun = async () => {
    if (!goal.trim()) {
      setError('Enter a goal first.');
      return;
    }
    setError('');
    reset();
    setTools([]);
    toolCounter.current = 0;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);

    let res: Response;
    try {
      res = await fetch(`${BASE}/agent/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: goal.trim() }),
        signal: controller.signal,
      });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError('Could not reach the API server.');
      }
      setRunning(false);
      return;
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 503) {
        setError(
          'The Claude agent is not configured. Make sure the `claude` CLI is installed and the MCP server is built (`npm run build`).',
        );
      } else if (res.status === 400) {
        setError(`Bad request: ${text.slice(0, 200)}`);
      } else {
        setError(`Server error ${res.status}: ${text.slice(0, 200)}`);
      }
      setRunning(false);
      return;
    }

    // Stream SSE from POST response
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    // Tool-call pairing: pending tool_use awaiting its tool_result
    const pendingTools: number[] = [];

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';

        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          let event: AgentEvent;
          try {
            event = JSON.parse(frame.slice(6)) as AgentEvent;
          } catch {
            continue;
          }

          addEvent(event);

          // Maintain tool timeline
          if (event.kind === 'tool_use') {
            const id = ++toolCounter.current;
            pendingTools.push(id);
            setTools((prev) => [
              ...prev,
              { id, toolName: event.toolName, input: event.input, status: 'pending' },
            ]);
          } else if (event.kind === 'tool_result') {
            const id = pendingTools.shift();
            if (id !== undefined) {
              const result = event.text;
              const failed = event.isError;
              setTools((prev) =>
                prev.map((t) =>
                  t.id === id ? { ...t, status: failed ? 'failed' : 'succeeded', result } : t,
                ),
              );
            }
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError('Stream interrupted.');
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <Page
      title="Agent / Live-Test"
      actions={
        running ? (
          <Button onClick={handleStop} variant="danger" size="md">Stop</Button>
        ) : (
          <Button
            onClick={() => void handleRun()}
            disabled={!goal.trim() || !activeDeviceId}
            variant="primary"
            size="md"
          >
            Run
          </Button>
        )
      }
    >
      {/* Goal input */}
      <div className="mb-4 flex gap-3 items-start">
        <div className="flex-1">
          <label className="block text-xs text-slate-400 mb-1">Device</label>
          {connectedDevices.length === 0 ? (
            <span className="text-sm text-slate-500">No device — connect one in the Devices view</span>
          ) : (
            <select
              value={activeDeviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              disabled={running}
              className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-200"
            >
              {connectedDevices.map((d) => (
                <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
              ))}
            </select>
          )}
        </div>
        <div className="flex-[3]">
          <label className="block text-xs text-slate-400 mb-1">Goal</label>
          <input
            type="text"
            placeholder="e.g. Open the app, tap the Login button and verify the form appears"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            disabled={running}
            onKeyDown={(e) => { if (e.key === 'Enter' && !running) void handleRun(); }}
            className="w-full rounded border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded border border-red-700/60 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Three-panel layout */}
      <div className="grid grid-cols-3 gap-4 h-[calc(100vh-280px)] min-h-0">
        {/* Left: Chat transcript */}
        <div className="col-span-2 flex flex-col min-h-0">
          <Card title="Transcript">
            <div
              ref={transcriptRef}
              className="overflow-auto"
              style={{ maxHeight: 'calc(100vh - 320px)' }}
            >
              {events.length === 0 && !running && (
                <p className="text-sm text-slate-500">Run a goal to see the agent transcript here.</p>
              )}
              {events.map((ev, i) => (
                <EventBubble key={i} event={ev} />
              ))}
              {running && events.length === 0 && (
                <p className="text-sm text-slate-400 animate-pulse">Agent starting…</p>
              )}
            </div>
          </Card>
        </div>

        {/* Right: Screenshot + Tool Timeline */}
        <div className="flex flex-col gap-4 min-h-0">
          <Card title="Device">
            {screenshotSrc ? (
              <img
                src={screenshotSrc}
                alt="Device screenshot"
                className="w-full rounded border border-slate-700 bg-slate-900 object-contain"
                style={{ maxHeight: 280 }}
              />
            ) : (
              <div className="flex items-center justify-center py-8 text-slate-500 text-xs text-center">
                {activeDeviceId ? 'Screenshot will appear when agent runs.' : 'Select a device.'}
              </div>
            )}
          </Card>

          <Card title="Tool Calls">
            <div className="overflow-auto" style={{ maxHeight: 'calc(100vh - 500px)' }}>
              {tools.length === 0 ? (
                <p className="text-xs text-slate-500">No tool calls yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {tools.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 text-xs">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          t.status === 'pending'
                            ? 'bg-amber-400 animate-pulse'
                            : t.status === 'succeeded'
                            ? 'bg-emerald-400'
                            : 'bg-red-400'
                        }`}
                      />
                      <span className="font-mono text-slate-300 truncate">{t.toolName}</span>
                      <span className="text-slate-500 shrink-0">{t.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>
      </div>
    </Page>
  );
}
