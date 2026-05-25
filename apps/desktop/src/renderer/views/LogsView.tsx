import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api';
import { useDevicesStore } from '../store/devices';
import { Page, Card, Button } from '../ui';

interface LogLine {
  timestamp: string;
  level: string;
  tag: string;
  message: string;
}

type Level = 'all' | 'V' | 'D' | 'I' | 'W' | 'E' | 'F';

const LEVEL_CLS: Record<string, string> = {
  V: 'text-slate-400',
  D: 'text-slate-300',
  I: 'text-blue-300',
  W: 'text-amber-300',
  E: 'text-red-400',
  F: 'text-red-500 font-bold',
};

const MAX_LINES = 1000;

function levelClass(level: string): string {
  return LEVEL_CLS[level] ?? 'text-slate-300';
}

export function LogsView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const [deviceId, setDeviceId] = useState('');
  const [level, setLevel] = useState<Level>('all');
  const [tag, setTag] = useState('');
  const [lines, setLines] = useState<LogLine[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');

  const esRef = useRef<EventSource | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeDeviceId = deviceId || connectedDevices[0]?.id || '';

  const stopStream = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    setStreaming(false);
  }, []);

  const startStream = useCallback(() => {
    if (!activeDeviceId) {
      setError('Select a device first.');
      return;
    }
    stopStream();
    setLines([]);
    setError('');

    const filter: { level?: string; tag?: string } = {};
    if (level !== 'all') filter.level = level;
    if (tag.trim()) filter.tag = tag.trim();

    const url = api.logsUrl(activeDeviceId, filter);
    const es = new EventSource(url);
    esRef.current = es;
    setStreaming(true);

    es.onmessage = (ev) => {
      try {
        const line = JSON.parse(ev.data as string) as LogLine;
        setLines((prev) => {
          const next = [...prev, line];
          return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
        });
      } catch {
        // skip malformed frames
      }
    };

    es.onerror = () => {
      setError('Log stream disconnected.');
      stopStream();
    };
  }, [activeDeviceId, level, tag, stopStream]);

  // Auto-scroll to bottom on new lines
  useEffect(() => {
    if (streaming) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [lines, streaming]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { stopStream(); };
  }, [stopStream]);

  return (
    <Page
      title="Logs"
      actions={
        streaming ? (
          <Button onClick={stopStream} variant="danger" size="md">Stop</Button>
        ) : (
          <Button onClick={startStream} variant="primary" size="md">Stream</Button>
        )
      }
    >
      <div className="flex flex-col h-full gap-4">
        {/* Filter bar */}
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Device</label>
              {connectedDevices.length === 0 ? (
                <span className="text-sm text-slate-500">No device connected</span>
              ) : (
                <select
                  value={activeDeviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-200"
                >
                  {connectedDevices.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Level</label>
              <select
                value={level}
                onChange={(e) => setLevel(e.target.value as Level)}
                className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-200"
              >
                {(['all', 'V', 'D', 'I', 'W', 'E', 'F'] as Level[]).map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Tag filter</label>
              <input
                type="text"
                placeholder="e.g. ActivityManager"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <Button
              onClick={streaming ? startStream : startStream}
              variant="secondary"
              size="md"
              disabled={!activeDeviceId}
            >
              Apply
            </Button>
          </div>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        </Card>

        {/* Log output */}
        <div className="flex-1 overflow-auto rounded border border-slate-700 bg-slate-950 p-3 font-mono text-xs">
          {lines.length === 0 && !streaming && (
            <p className="text-slate-500">Press Stream to start watching logcat.</p>
          )}
          {lines.length === 0 && streaming && (
            <p className="text-slate-500">Waiting for log lines…</p>
          )}
          {lines.map((ln, i) => (
            <div key={i} className={`leading-5 ${levelClass(ln.level)}`}>
              <span className="text-slate-600 select-none">{ln.timestamp} </span>
              <span className="text-slate-500">[{ln.level}/{ln.tag}] </span>
              <span>{ln.message}</span>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        <div className="text-xs text-slate-600">
          {lines.length} line{lines.length !== 1 ? 's' : ''} (cap: {MAX_LINES})
          {streaming ? ' — streaming' : ''}
        </div>
      </div>
    </Page>
  );
}
