import { useRef, useState } from 'react';
import { FileText, Trash2, Upload, ExternalLink } from 'lucide-react';
import { DOC_EXTENSIONS, LIMITS, type DocKind, type ProjectDoc } from '@mobpilot/shared';
import { del, fileToBase64, post, put } from '../../lib/api';
import { keys, useDocs } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { bytes, cx, timeAgo } from '../../lib/format';
import { Button, EmptyState, IconButton, Select, Spinner, confirmDialog, toast } from '../../ui';

export const DOC_KINDS: { value: DocKind; label: string }[] = [
  { value: 'sow', label: 'SOW' }, { value: 'prd', label: 'PRD / requirements' }, { value: 'spec', label: 'Spec / design' },
  { value: 'test-plan', label: 'Test plan' }, { value: 'release-notes', label: 'Release notes' }, { value: 'credentials', label: 'Test accounts' }, { value: 'other', label: 'Other' },
];
const ACCEPT = DOC_EXTENSIONS.join(',');

/** Same rules as the server, checked before uploading so the user gets instant feedback. */
export function docProblem(f: File): string | undefined {
  const ext = /\.[^.]+$/.exec(f.name.toLowerCase())?.[0] ?? '';
  if (ext === '.doc') return 'Old Word .doc files aren\'t supported — open it in Word and "Save as" .docx or PDF.';
  if (!(DOC_EXTENSIONS as readonly string[]).includes(ext)) return `Unsupported file type${ext ? ` ${ext}` : ''}. Use ${DOC_EXTENSIONS.join(', ')}.`;
  if (f.size === 0) return 'The file is empty.';
  if (f.size > LIMITS.docBytes) return `The file is ${bytes(f.size)}; the limit is ${bytes(LIMITS.docBytes)}. Compress the PDF or split it into parts.`;
  return undefined;
}

/** Project document library (SOW, PRD, specs…) that the agent reads before testing. */
export function DocsPanel({ projectId, compact }: { projectId: string; compact?: boolean }) {
  const docs = useDocs(projectId);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [drag, setDrag] = useState(false);

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => {
      const problem = docProblem(f);
      if (problem) toast('error', `Couldn't add ${f.name}`, problem);
      return !problem;
    });
    if (!list.length) return;
    setUploading((n) => n + list.length);
    for (const f of list) {
      try {
        await post<ProjectDoc>(`/projects/${projectId}/docs`, { name: f.name, mime: f.type || 'application/octet-stream', base64: await fileToBase64(f) });
        toast('success', `Added ${f.name}`);
      } catch (e) {
        toast.error(e, `Couldn't add ${f.name}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    invalidate(keys.docs(projectId));
    invalidate(keys.summary(projectId));
  };

  const remove = async (d: ProjectDoc) => {
    if (!(await confirmDialog({ title: `Remove ${d.name}?`, body: 'The agent will no longer see this document.', danger: true, confirmLabel: 'Remove' }))) return;
    await del(`/projects/${projectId}/docs/${d.id}`).catch((e) => toast.error(e));
    invalidate(keys.docs(projectId));
    invalidate(keys.summary(projectId));
  };

  const setKind = async (d: ProjectDoc, kind: DocKind) => {
    await put(`/projects/${projectId}/docs/${d.id}`, { kind }).catch((e) => toast.error(e));
    invalidate(keys.docs(projectId));
  };

  const list = docs.data ?? [];
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}
      className={cx('rounded-card border border-dashed transition-colors', drag ? 'border-accent bg-accent-soft' : 'border-line-strong')}
    >
      <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ''; }} />
      {list.length === 0 && !docs.loading ? (
        <EmptyState className={compact ? 'py-8' : ''} icon={<FileText size={20} />} title="Add project documents"
          body="Drop your SOW, PRD, specs or test plan (PDF, DOCX, Markdown, text). The agent reads them before planning tests and asks you about anything unclear."
          action={<Button variant="primary" icon={<Upload size={14} />} loading={uploading> 0} onClick={() => input.current?.click()}>Upload documents</Button>} />
      ) : (
        <div className="p-2">
          {list.map((d) => (
            <div key={d.id} className="group flex items-center gap-3 rounded-control px-2.5 py-2 hover:bg-surface-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-surface-3 text-fg-2"><FileText size={15} /></div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-body-s font-medium" title={d.name}>{d.name}</div>
                <div className="truncate text-caption text-fg-3">{bytes(d.size)} · added {timeAgo(d.addedAt)}{d.textPath ? ' · text extracted' : ''}</div>
              </div>
              {/* Select is always w-full; the wrapper sets its width so the name column keeps its space. */}
              <div className="w-[150px] shrink-0">
                <Select value={d.kind} onChange={(e) => void setKind(d, e.target.value as DocKind)} aria-label="Document type">
                  {DOC_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                </Select>
              </div>
              <div className="flex shrink-0 items-center">
                <IconButton label="Open" size="sm" onClick={() => void window.mobpilot.openPath(d.path)}><ExternalLink size={14} /></IconButton>
                <IconButton label="Remove" size="sm" onClick={() => void remove(d)}><Trash2 size={14} /></IconButton>
              </div>
            </div>
          ))}
          <div className="flex items-center gap-2 px-2.5 pt-2 pb-1">
            <Button size="sm" variant="ghost" icon={uploading ? <Spinner size={13} /> : <Upload size={13} />} onClick={() => input.current?.click()}>Add more</Button>
            <span className="text-caption text-fg-3">or drop files here</span>
          </div>
        </div>
      )}
    </div>
  );
}
