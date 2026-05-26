import { useState } from 'react';
import type React from 'react';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import { Badge } from '../ui';

function ToolResultImage({ data, mimeType }: { data: string; mimeType: string }): JSX.Element {
  const [zoomed, setZoomed] = useState(false);
  const src = `data:${mimeType};base64,${data}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="block overflow-hidden rounded-md border border-zinc-700 bg-black transition hover:border-emerald-500/40"
        title="Click to enlarge"
      >
        <img src={src} alt="agent capture" className="max-h-48 w-full object-contain" />
      </button>
      {zoomed && (
        <div
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-8 animate-[fadeIn_0.15s_ease-out]"
        >
          <img
            src={src}
            alt="agent capture (enlarged)"
            className="max-h-full max-w-full rounded-lg shadow-2xl"
          />
        </div>
      )}
    </>
  );
}

// ─── Tool-call timeline entry ───────────────────────────────────────────────

export interface ToolEntry {
  id: number;
  toolName: string;
  input: unknown;
  status: 'pending' | 'succeeded' | 'failed';
  result?: string;
}

// ─── Per-event chat bubble ───────────────────────────────────────────────────

function formatTime(now: Date = new Date()): string {
  return now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function EventBubble({ event }: { event: AgentEvent }): JSX.Element | null {
  const time = formatTime();

  switch (event.kind) {
    case 'init':
      return (
        <div className="text-center py-1">
          <span className="rounded-full bg-zinc-700/60 border border-zinc-600 px-2.5 py-0.5 text-[10px] text-zinc-300">
            Session · {event.sessionId.slice(0, 8)}
          </span>
        </div>
      );
    case 'text':
      return (
        <div className="flex gap-2 my-1 group">
          <span className="text-[10px] text-zinc-400 font-mono shrink-0 mt-0.5 select-none">
            {time} ▸
          </span>
          <div className="rounded-lg bg-zinc-700/50 border border-zinc-600/60 px-2.5 py-1.5 text-xs text-zinc-100 whitespace-pre-wrap min-w-0 flex-1">
            {event.text}
          </div>
        </div>
      );
    case 'tool_use':
      return (
        <div className="my-1 flex gap-2">
          <span className="text-[10px] text-zinc-400 font-mono shrink-0 mt-0.5 select-none">
            {time} ▸
          </span>
          <details className="flex-1 rounded-lg border border-violet-700/30 bg-violet-950/20 px-2.5 py-1.5 min-w-0">
            <summary className="cursor-pointer text-[11px] text-violet-300 select-none font-mono">
              ⚙ {event.toolName}
            </summary>
            <pre className="mt-1.5 overflow-auto text-[10px] text-emerald-300 font-mono max-h-24">
              {JSON.stringify(event.input, null, 2)}
            </pre>
          </details>
        </div>
      );
    case 'tool_result': {
      const images = event.images ?? [];
      return (
        <div className="my-1 flex gap-2">
          <span className="text-[10px] text-zinc-400 font-mono shrink-0 mt-0.5 select-none">
            {time} ▸
          </span>
          <div className={`flex-1 rounded-lg border px-2.5 py-1.5 ${
            event.isError
              ? 'border-red-700/40 bg-red-950/20'
              : 'border-emerald-700/30 bg-emerald-950/20'
          }`}>
            <span className={`text-[10px] font-mono ${event.isError ? 'text-red-400' : 'text-emerald-400'}`}>
              {event.isError ? '✗ error' : '✓ ok'}
              {images.length > 0 && (
                <span className="ml-2 text-zinc-500">· {images.length} image{images.length > 1 ? 's' : ''}</span>
              )}
            </span>

            {/* Inline screenshots */}
            {images.length > 0 && (
              <div className={`mt-1.5 grid gap-1.5 ${images.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                {images.map((img, i) => (
                  <ToolResultImage key={i} data={img.data} mimeType={img.mimeType} />
                ))}
              </div>
            )}

            {event.text && (
              <p className="mt-1 text-[10px] text-zinc-400 whitespace-pre-wrap max-h-24 overflow-auto font-mono">
                {event.text}
              </p>
            )}
          </div>
        </div>
      );
    }
    case 'result':
      return (
        <div className="flex items-center gap-2 py-1.5">
          <Badge status={event.isError ? 'failed' : 'passed'} />
          <span className="text-xs text-zinc-200">{event.summary}</span>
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
      className="overflow-auto flex-1 space-y-0.5"
      style={{ maxHeight: '100%' }}
    >
      {events.length === 0 && !running && (
        <p className="text-xs text-zinc-400 px-1">Run a goal to see the agent transcript here.</p>
      )}
      {events.map((ev, i) => (
        <EventBubble key={i} event={ev} />
      ))}
      {running && events.length === 0 && (
        <p className="text-xs text-zinc-300 animate-pulse px-1">Agent starting…</p>
      )}
    </div>
  );
}

// ─── Tool log panel ──────────────────────────────────────────────────────────

export function AgentToolLog({ tools }: { tools: ToolEntry[] }): JSX.Element {
  return (
    <div className="overflow-auto">
      {tools.length === 0 ? (
        <p className="text-[10px] text-zinc-600 font-mono">No tool calls yet.</p>
      ) : (
        <ul className="space-y-1">
          {tools.map((t) => (
            <li key={t.id} className="flex items-center gap-2 font-mono text-xs text-emerald-300">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  t.status === 'pending'
                    ? 'bg-amber-400 animate-pulse'
                    : t.status === 'succeeded'
                    ? 'bg-emerald-400'
                    : 'bg-red-400'
                }`}
              />
              <span className="truncate">{t.toolName}</span>
              <span className={`shrink-0 text-[10px] ${
                t.status === 'pending' ? 'text-amber-400/60' :
                t.status === 'succeeded' ? 'text-emerald-500/60' :
                'text-red-400/60'
              }`}>{t.status}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
