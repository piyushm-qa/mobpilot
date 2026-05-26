import { useEffect, useRef, useState, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import { Save, Play, RotateCcw, Copy, Loader2, FileCode2 } from 'lucide-react';
import { api } from '../api';

type Language = 'yaml' | 'javascript';

interface RunResult {
  passed: boolean;
  output: string;
  durationMs: number;
}

/**
 * Live-editing panel for the agent's flow script.
 *
 * - Monaco editor bound to /scripts/{projectId}/{sessionId}
 * - SSE feed pushes updates whenever the agent calls write_script
 * - User edits → Save persists + emits to other listeners
 * - Run executes via the right runner (Maestro for Mob, Playwright for Web)
 */
export function ScriptPanel({
  projectId,
  sessionId,
  platform,
  deviceId,
  startUrl,
}: {
  projectId: string;
  sessionId: string | null;
  platform: 'Mob' | 'Web';
  deviceId?: string;
  startUrl?: string;
}): JSX.Element {
  const language: Language = platform === 'Web' ? 'javascript' : 'yaml';

  const [content, setContent] = useState('');
  // Last-saved snapshot so Reset can revert local edits.
  const lastSavedRef = useRef('');
  const [dirty, setDirty] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Avoid feedback loops: when our own POST triggers an SSE frame, ignore it.
  const inFlightSelfWriteRef = useRef(0);

  // Without a session id (e.g. a fresh project before any run), the script
  // routes still work but use the project id as the bucket so the editor isn't
  // dead. We use 'draft' as a placeholder.
  const sid = sessionId ?? 'draft';

  // ── Subscribe to live updates from the agent ──────────────────────────────
  useEffect(() => {
    const es = new EventSource(api.scriptStreamUrl(projectId, sid, language));
    es.onmessage = (ev) => {
      try {
        const doc = JSON.parse(ev.data) as { language: Language; content: string };
        if (doc.language !== language) return;
        // Skip the frame our own save produced — otherwise the editor flickers
        // and resets the user's cursor on every keystroke they save.
        if (inFlightSelfWriteRef.current > 0) {
          inFlightSelfWriteRef.current--;
          return;
        }
        setContent(doc.content);
        lastSavedRef.current = doc.content;
        setDirty(false);
      } catch { /* ignore malformed frames */ }
    };
    es.onerror = () => { /* EventSource auto-reconnects; nothing to do */ };
    return () => es.close();
  }, [projectId, sid, language]);

  const handleChange = useCallback((value: string | undefined): void => {
    const next = value ?? '';
    setContent(next);
    setDirty(next !== lastSavedRef.current);
  }, []);

  const handleSave = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      inFlightSelfWriteRef.current++;
      await api.saveScript(projectId, sid, content, language);
      lastSavedRef.current = content;
      setDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    }
  }, [projectId, sid, content, language]);

  const handleRun = useCallback(async (): Promise<void> => {
    if (dirty) await handleSave();
    setError(null);
    setRunning(true);
    setRunResult(null);
    try {
      const r = await api.runScript(projectId, sid, { platform, deviceId, startUrl });
      setRunResult(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Run failed');
    } finally {
      setRunning(false);
    }
  }, [projectId, sid, platform, deviceId, startUrl, dirty, handleSave]);

  const handleReset = useCallback((): void => {
    setContent(lastSavedRef.current);
    setDirty(false);
  }, []);

  const handleCopy = useCallback(async (): Promise<void> => {
    await navigator.clipboard.writeText(content);
  }, [content]);

  const placeholder = platform === 'Web'
    ? '// Playwright script — has `page` and `log(...)` in scope\n// Example:\n// await page.goto(\'https://example.com\');\n// await page.getByText(\'Get Started\').click();\n// log(\'first screen loaded\');\n'
    : '# Maestro flow YAML\n# Example:\n# appId: com.example.app\n# ---\n# - launchApp\n# - tapOn: \"Get Started\"\n# - assertVisible: \"Welcome\"\n';

  return (
    <div className="flex h-full flex-col bg-zinc-950">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-zinc-800 bg-zinc-900/60 px-2 py-1.5">
        <FileCode2 size={12} className="text-emerald-400" />
        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          {language === 'yaml' ? 'Maestro YAML' : 'Playwright JS'}
        </span>
        {dirty && <span className="rounded-full bg-amber-500/15 px-1.5 text-[9px] font-medium text-amber-300">unsaved</span>}

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            title="Copy to clipboard"
            className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
          >
            <Copy size={11} />
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={!dirty}
            title="Reset to last saved"
            className="rounded p-1 text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <RotateCcw size={11} />
          </button>
          <button
            type="button"
            onClick={() => { void handleSave(); }}
            disabled={!dirty}
            title="Save"
            className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[10px] font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-40"
          >
            <Save size={10} />
            Save
          </button>
          <button
            type="button"
            onClick={() => { void handleRun(); }}
            disabled={running || content.trim().length === 0}
            title="Run via Maestro (Mob) or Playwright (Web)"
            className="flex items-center gap-1 rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-40"
          >
            {running ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />}
            {running ? 'Running…' : 'Run'}
          </button>
        </div>
      </div>

      {/* Editor */}
      <div className="flex-1 min-h-0">
        <Editor
          language={language === 'yaml' ? 'yaml' : 'javascript'}
          value={content}
          theme="vs-dark"
          onChange={handleChange}
          options={{
            fontSize: 12,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            tabSize: 2,
            renderLineHighlight: 'gutter',
            placeholder, // not all monaco versions honor this — placeholder also hinted via empty-state below
          }}
        />
        {content.trim().length === 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-12 px-4 text-[10px] text-zinc-600 font-mono whitespace-pre">
            {placeholder}
          </div>
        )}
      </div>

      {/* Error banner + run output */}
      {error && (
        <div className="shrink-0 border-t border-red-900/60 bg-red-950/40 px-3 py-1.5 text-[11px] text-red-300">
          {error}
        </div>
      )}
      {runResult && (
        <div className="shrink-0 max-h-44 overflow-auto border-t border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[10px]">
          <div className={`mb-1 font-semibold ${runResult.passed ? 'text-emerald-400' : 'text-red-400'}`}>
            {runResult.passed ? '✓ PASSED' : '✗ FAILED'} · {runResult.durationMs}ms
          </div>
          <pre className="whitespace-pre-wrap text-zinc-400">{runResult.output || '(no output)'}</pre>
        </div>
      )}
    </div>
  );
}
