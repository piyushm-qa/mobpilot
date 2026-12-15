import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { ArrowUp, FileText, Loader2, Mic, Plus, Square, X } from 'lucide-react';
import { DOC_EXTENSIONS, LIMITS, type ProjectDoc, type SessionStatus } from '@mobpilot/shared';
import { del, fileToBase64, post } from '../../lib/api';
import { keys } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { startRecording, voiceError, type Recording } from '../../lib/voice';
import { toast, type Tone } from '../../ui';

export const SESSION_STATUS_TONE: Record<SessionStatus, Tone> = { running: 'running', waiting: 'warning', done: 'success', error: 'danger', stopped: 'neutral', queued: 'queued', interrupted: 'warning' };
export const SESSION_STATUS_LABEL: Record<SessionStatus, string> = { running: 'Working', waiting: 'Needs your input', done: 'Done', error: 'Error', stopped: 'Stopped', queued: 'Waiting for a free slot', interrupted: 'Interrupted' };

interface Attachment { key: string; name: string; state: 'uploading' | 'ready'; docId?: string }

const extOf = (name: string): string => /\.[^.]+$/.exec(name.toLowerCase())?.[0] ?? '';
/** Why a file can't be attached, in words, or null. */
export function attachProblem(f: { name: string; size: number }): string | null {
  if (!(DOC_EXTENSIONS as readonly string[]).includes(extOf(f.name))) return `"${f.name}": use ${DOC_EXTENSIONS.join(', ')}.`;
  if (f.size > LIMITS.docBytes) return `"${f.name}" is over ${Math.round(LIMITS.docBytes / 1048576)} MB.`;
  if (f.size === 0) return `"${f.name}" is empty.`;
  return null;
}

/** The message the agent gets: the typed text plus where the attached documents are. */
export function composeMessage(text: string, names: string[]): string {
  if (!names.length) return text;
  const list = names.map((n) => `"${n}"`).join(', ');
  const note = `Attached ${names.length === 1 ? 'document' : 'documents'}: ${list}. ${names.length === 1 ? 'It is' : 'They are'} saved in the project documents; get_context gives the file path to read.`;
  return text ? `${text}\n\n${note}` : `Please read the attached ${names.length === 1 ? 'document' : 'documents'} and use ${names.length === 1 ? 'it' : 'them'}. ${note}`;
}

const canUseVoice = (): boolean => window.mobpilot?.platform === 'win32' && typeof AudioContext !== 'undefined';

/**
 * Message box for an agent session: type, attach documents (button, drag and drop or paste) and dictate.
 * A running session gets the text as extra guidance; a finished one resumes with it. `bare` drops the
 * Studio footer chrome so other pages can place it in their own bar. `toolbar` goes next to the attach
 * button in place of the keyboard hint (the hint still gives way to voice and upload status).
 */
export function Composer({ projectId, sessionId, status, bare, placeholder, onSent, toolbar }: {
  projectId: string; sessionId: string; status?: SessionStatus; bare?: boolean; placeholder?: string; onSent?: () => void; toolbar?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  // Voice (speech to text), like Claude Code: click the mic, say everything, click again; the whole
  // recording goes to Whisper and the exact text is added to the box.
  const [voice, setVoice] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<Recording | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const voiceOk = canUseVoice();

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(bare ? 140 : 220, el.scrollHeight)}px`;
  }, [text, bare]);
  // Leaving the page while listening turns the microphone off.
  useEffect(() => () => rec.current?.cancel(), []);
  useEffect(() => {
    if (voice !== 'recording') return;
    setSeconds(0);
    const t = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [voice]);

  const attach = (list: FileList | File[]): void => {
    for (const f of Array.from(list)) {
      const problem = attachProblem(f);
      if (problem) { toast('error', 'Not attached', problem); continue; }
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2)}`;
      setFiles((fs) => [...fs, { key, name: f.name, state: 'uploading' }]);
      void (async () => {
        try {
          const doc = await post<ProjectDoc>(`/projects/${projectId}/docs`, { name: f.name, mime: f.type || 'application/octet-stream', base64: await fileToBase64(f) });
          setFiles((fs) => fs.map((x) => (x.key === key ? { ...x, state: 'ready', docId: doc.id } : x)));
          invalidate(keys.docs(projectId));
        } catch (e) {
          setFiles((fs) => fs.filter((x) => x.key !== key));
          toast.error(e, `"${f.name}" not uploaded`);
        }
      })();
    }
  };
  /** Removing an attachment before sending also removes the document it uploaded. */
  const detach = (a: Attachment): void => {
    setFiles((fs) => fs.filter((x) => x.key !== a.key));
    if (a.docId) void del(`/projects/${projectId}/docs/${a.docId}`).then(() => invalidate(keys.docs(projectId))).catch(() => {});
  };

  const uploading = files.some((f) => f.state === 'uploading');
  const ready = files.filter((f) => f.state === 'ready');
  const canSend = (!!text.trim() || ready.length > 0) && !busy && !uploading && voice !== 'transcribing';
  const send = async () => {
    if (!canSend) return;
    const t = composeMessage(text.trim(), ready.map((f) => f.name));
    if (t.length > LIMITS.message) { toast('error', 'Message too long', `Max ${LIMITS.message.toLocaleString()} characters. Attach long text as a document instead.`); return; }
    setBusy(true);
    try { await post(`/projects/${projectId}/sessions/${sessionId}/messages`, { text: t }); setText(''); setFiles([]); onSent?.(); }
    catch (e) { toast.error(e, 'Message not sent'); } finally { setBusy(false); }
  };

  /** Click to record, click again to get the text. Esc while recording throws the recording away. */
  const finishVoice = async (): Promise<void> => {
    const r = rec.current; rec.current = null;
    if (!r) return;
    setVoice('transcribing'); setLevel(0);
    try {
      const words = await r.stop();
      if (words) setText((t) => (t.trim() ? `${t.replace(/\s+$/, '')} ${words}` : words));
      else toast('info', 'Voice input', 'No words were heard. Check the microphone and speak a little closer.');
    } catch (e) { toast.error(e, 'Voice input'); }
    finally {
      setVoice('idle');
      requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
    }
  };
  const toggleVoice = async (): Promise<void> => {
    if (voice === 'starting' || voice === 'transcribing') return;
    if (voice === 'recording') { await finishVoice(); return; }
    setVoice('starting');
    try {
      rec.current = await startRecording({ onLevel: setLevel, onLimit: () => void finishVoice() });
      setVoice('recording');
    } catch (e) { setVoice('idle'); toast('error', 'Voice input', voiceError(e)); }
  };
  const cancelVoice = (): void => { rec.current?.cancel(); rec.current = null; setVoice('idle'); setLevel(0); };

  const onDrop = (e: DragEvent): void => {
    e.preventDefault(); setDragging(false);
    if (e.dataTransfer.files.length) attach(e.dataTransfer.files);
  };
  const onPaste = (e: ClipboardEvent): void => {
    if (e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); }
  };

  const hint = placeholder ?? (status === 'waiting' ? 'Answer the question above, or type a message…'
    : status === 'running' ? 'Add guidance while the agent works…'
      : 'Continue: ask for more tests, a fix, a re-run…');
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const footer = voice === 'starting' ? 'Starting the microphone…'
    : voice === 'recording' ? `Recording ${clock} · speak, then click the mic to get the text · Esc to cancel`
      : voice === 'transcribing' ? 'Turning your speech into text…'
      : uploading ? 'Uploading…' : toolbar ? '' : 'Enter to send · Shift+Enter for a new line';

  const box = (
    <div role="group" aria-label="Agent message" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }} onDrop={onDrop}
      className={cx('rounded-tile border bg-bg transition-[border-color,box-shadow] duration-150 focus-within:border-prompt-focus focus-within:ring-2 focus-within:ring-prompt-ring',
        dragging ? 'border-prompt-focus ring-2 ring-prompt-ring' : voice === 'recording' ? 'border-danger' : 'border-line-strong', !bare && 'mx-auto max-w-[820px]')}>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
          {files.map((f) => (
            <span key={f.key} className="inline-flex max-w-full items-center gap-1.5 rounded-control border border-line bg-surface-2 py-1 pr-1 pl-2 text-caption">
              {f.state === 'uploading' ? <Loader2 size={13} className="shrink-0 animate-spin text-fg-3" /> : <FileText size={13} className="shrink-0 text-fg-3" />}
              <span className="max-w-[220px] truncate" title={f.name}>{f.name}</span>
              <button type="button" aria-label={`Remove ${f.name}`} disabled={f.state === 'uploading'} onClick={() => detach(f)}
                className="rounded-kbd p-0.5 text-fg-3 hover:bg-surface-3 hover:text-fg disabled:opacity-40"><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <div className="flex items-start gap-2 pt-2.5 pr-2 pl-3.5">
        <textarea ref={ta} rows={1} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={dragging ? 'Drop to attach…' : voice === 'recording' ? 'Listening… speak now' : voice === 'transcribing' ? 'Writing your words…' : hint} aria-label="Message to the agent"
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && voice === 'recording') { e.preventDefault(); cancelVoice(); return; }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
          }}
          className={cx('min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-body-s leading-relaxed outline-none placeholder:text-fg-3', bare ? 'max-h-[140px]' : 'max-h-[220px]')} />
        {voiceOk && (
          <button type="button" onClick={() => void toggleVoice()} disabled={voice === 'starting' || voice === 'transcribing'}
            aria-label={voice === 'recording' ? 'Stop and get the text' : 'Voice input'} aria-pressed={voice === 'recording'}
            title={voice === 'recording' ? 'Stop and get the text' : 'Voice input: click, speak, click again for the text'}
            className={cx('relative flex h-7 w-7 shrink-0 items-center justify-center rounded-control transition-colors',
              voice === 'recording' ? 'bg-danger text-white' : 'text-fg-3 hover:bg-surface-2 hover:text-fg')}>
            {voice === 'recording' && <span aria-hidden className="absolute inset-0 rounded-control bg-danger/40 transition-transform duration-100" style={{ transform: `scale(${1 + level * 0.6})` }} />}
            {voice === 'starting' || voice === 'transcribing' ? <Loader2 size={15} className="relative animate-spin" /> : voice === 'recording' ? <Square size={11} className="relative fill-current" /> : <Mic size={15} />}
          </button>
        )}
      </div>
      <div className="flex items-center gap-1.5 px-2 pt-1 pb-2">
        <button type="button" onClick={() => picker.current?.click()} aria-label="Attach a document" title={`Attach a document (${DOC_EXTENSIONS.join(', ')}). You can also drag files here.`}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-fg-3 transition-colors hover:bg-surface-2 hover:text-fg">
          <Plus size={16} />
        </button>
        <input ref={picker} type="file" multiple hidden accept={DOC_EXTENSIONS.join(',')}
          onChange={(e) => { if (e.target.files) attach(e.target.files); e.target.value = ''; }} />
        <span className="h-4 w-px shrink-0 bg-line" />
        {toolbar && <div className="shrink-0 pl-0.5">{toolbar}</div>}
        <span className={cx('min-w-0 flex-1 truncate pl-1 text-caption', voice === 'recording' ? 'text-danger' : 'text-fg-3')} title={footer || undefined}>{footer}</span>
        <button type="button" disabled={!canSend} onClick={() => void send()} aria-label="Send"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent text-white transition-opacity disabled:opacity-30">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowUp size={15} />}
        </button>
      </div>
    </div>
  );
  if (bare) return box;
  return <div className="border-t border-line bg-surface-1 px-4 py-3">{box}</div>;
}
