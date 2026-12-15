import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Film, Image as ImageIcon, X } from 'lucide-react';
import type { BugRegion } from '@mobpilot/shared';
import { apiUrl } from '../../lib/api';
import { useArtifacts } from '../../lib/data';
import { cx } from '../../lib/format';

/** Every marked area of a bug (older bugs have only the first). */
export const bugRegions = (b: { region?: BugRegion; regions?: BugRegion[] }): BugRegion[] => (b.regions?.length ? b.regions : b.region ? [b.region] : []);

const fileUrl = (projectId: string, id: string) => apiUrl(`/projects/${projectId}/artifacts/${id}/file`);

/**
 * A screenshot with every bug area marked by a pulsing red dotted box or circle.
 * Regions are in screenshot pixels. The overlay sits in a wrapper that is
 * exactly the rendered image's size, so it stays on target at any zoom level.
 * Size the picture with `imgClassName` (max-h/max-w keep the aspect ratio).
 * `labels` writes what is wrong next to each box (full-screen view; a thumbnail is too small for it).
 */
export function HighlightedShot({ projectId, artifactId, regions, labels, className, imgClassName = 'h-48 w-auto', onOpen }: { projectId: string; artifactId: string; regions?: BugRegion[]; labels?: boolean; className?: string; imgClassName?: string; onOpen?: () => void }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const pad = size ? Math.max(6, Math.min(size.w, size.h) / 60) : 0;
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag {...(onOpen ? { type: 'button' as const, onClick: onOpen } : {})} className={cx('relative inline-block max-w-full overflow-hidden rounded-control border border-line bg-black align-top', onOpen && 'cursor-zoom-in', className)}>
      <img src={fileUrl(projectId, artifactId)} alt="Bug screenshot" decoding="async" className={cx('block', imgClassName)}
        onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      {size && regions?.map((region, i) => {
        const grow = region.shape === 'circle' ? 0.2 : 0;
        const w = region.width * (1 + grow) + pad * 2; const h = region.height * (1 + grow) + pad * 2;
        const x = region.x + region.width / 2 - w / 2; const y = region.y + region.height / 2 - h / 2;
        const right = (x + w / 2) / size.w > 0.6;
        return (
          <span key={i} title={region.label} className={cx('bug-highlight pointer-events-none absolute border-[3px] border-dashed border-danger bg-danger/10', region.shape === 'circle' ? 'rounded-[50%]' : 'rounded-tag')}
            style={{ left: `${(x / size.w) * 100}%`, top: `${(y / size.h) * 100}%`, width: `${(w / size.w) * 100}%`, height: `${(h / size.h) * 100}%` }}>
            {labels && region.label && (
              <span className={cx('absolute w-max max-w-64 rounded-tag bg-danger-solid px-1.5 py-0.5 text-left text-caption font-semibold text-white',
                right ? '-right-[3px]' : '-left-[3px]', y / size.h < 0.06 ? 'top-full mt-1' : 'bottom-full mb-1')}>{region.label}</span>
            )}
          </span>
        );
      })}
    </Tag>
  );
}

/**
 * Full-screen view of a screenshot, keeping its highlight. Portalled to <body>
 * so no panel, scroll container or the app's top bar can clip or cover it.
 * Click anywhere or press Esc to close.
 */
export function ShotLightbox({ projectId, artifactId, regions, onClose }: { projectId: string; artifactId: string; regions?: BugRegion[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 p-6 animate-fade-in" onClick={onClose}>
      <HighlightedShot projectId={projectId} artifactId={artifactId} regions={regions} labels imgClassName="h-auto w-auto max-h-[calc(100vh-48px)] max-w-[calc(100vw-48px)]" />
      <button type="button" aria-label="Close" className="absolute top-4 right-4 rounded-full bg-black/60 p-1.5 text-white/90 hover:text-white"><X size={20} /></button>
    </div>,
    document.body,
  );
}

/** Thumbnails of a bug's evidence: screenshots and screen recordings. Click to enlarge. */
export function EvidenceStrip({ projectId, ids, regions, skipAnnotated }: { projectId: string; ids: string[]; regions?: BugRegion[]; skipAnnotated?: boolean }) {
  const artifacts = useArtifacts(projectId);
  const [zoom, setZoom] = useState<string | null>(null);
  const byId = new Map((artifacts.data ?? []).map((a) => [a.id, a] as const));
  const list = ids.filter((id) => !skipAnnotated || !byId.get(id)?.label?.startsWith('Bug (highlighted)'));
  const isVideo = (id: string) => byId.get(id)?.mime.startsWith('video/') ?? false;
  const zoomed = zoom ? byId.get(zoom) : undefined;
  // The clean screenshot gets the live highlight; the annotated copy already has it burned in.
  const highlighted = list.find((x) => !isVideo(x) && !byId.get(x)?.label?.startsWith('Bug (highlighted)'));
  return (
    <>
      <div className="flex flex-wrap gap-3">
        {list.map((id) => isVideo(id) ? (
          <div key={id} className="overflow-hidden rounded-control border border-line bg-black">
            <video src={fileUrl(projectId, id)} controls preload="metadata" className="h-48 w-auto" />
            <div className="flex items-center gap-1.5 bg-surface-2 px-2 py-1 text-caption text-fg-3"><Film size={12} />{byId.get(id)?.label ?? 'Screen recording'}</div>
          </div>
        ) : (
          <div key={id}>
            <HighlightedShot projectId={projectId} artifactId={id} onOpen={() => setZoom(id)} regions={id === highlighted ? regions : undefined} />
            <div className="mt-1 flex items-center gap-1 text-caption text-fg-3"><ImageIcon size={11} />{byId.get(id)?.label?.replace(/^Bug( \(highlighted\))?: /, '') ?? 'Screenshot'}</div>
          </div>
        ))}
      </div>
      {zoomed && <ShotLightbox projectId={projectId} artifactId={zoomed.id} regions={zoomed.id === highlighted ? regions : undefined} onClose={() => setZoom(null)} />}
    </>
  );
}
