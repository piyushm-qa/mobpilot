import type React from 'react';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import { Badge } from '../ui';

// ─── Tool-call timeline entry ───────────────────────────────────────────────

export interface ToolEntry {
  id: number;
  toolName: string;
  input: unknown;
  status: 'pending' | 'succeeded' | 'failed';
  result?: string;
}

// ─── Per-event chat bubble ───────────────────────────────────────────────────

export function EventBubble({ event }: { event: AgentEvent }): JSX.Element | null {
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

// ─── Transcript panel ────────────────────────────────────────────────────────

export function AgentTranscript({
  events,
  running,
  transcriptRef,
}: {
  events: AgentEvent[];
  running: boolean;
  transcriptRef?: React.RefObject<HTMLDivElement>;
}): JSX.Element {
  return (
    <div
      ref={transcriptRef}
      className="overflow-auto flex-1"
      style={{ maxHeight: '100%' }}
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
  );
}

// ─── Tool log panel ──────────────────────────────────────────────────────────

export function AgentToolLog({ tools }: { tools: ToolEntry[] }): JSX.Element {
  return (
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
  );
}
