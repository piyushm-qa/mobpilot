import { useCallback, useEffect, useState } from 'react';
import { Button, Spinner, cx, formatBytes } from '@mobpilot/ui';
import { Download, ExternalLink, FileText, Play } from 'lucide-react';
import { FILE_KIND_LABEL, fileTitle, fileView } from './format';
import type { FileDto, FileLink, ViewerApi } from './types';

/**
 * Signed links last 15 minutes. One is kept a little less than that, so a picture shown again
 * reuses it; a download always asks for its own.
 */
const links = new Map<string, { url: string; until: number }>();

const fetchLink = async (api: ViewerApi, file: FileDto, download = false): Promise<string> => {
  const key = file.uuid;
  const cached = links.get(key);
  if (!download && cached && cached.until > Date.now()) return cached.url;
  const out = await api.get<FileLink>(`${api.base}/files/${file.uuid}/url${download ? '?download=true' : ''}`);
  if (!download) links.set(key, { url: out.url, until: Date.now() + Math.max(0, out.expires_in - 60) * 1000 });
  return out.url;
};

/** A link for a file shown on the page; asks again once if the picture stops loading (an expired link). */
function useLink(api: ViewerApi, file: FileDto, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);
  useEffect(() => {
    if (!enabled || !file.uploaded) return;
    let live = true;
    fetchLink(api, file).then((u) => live && setUrl(u), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [api, file, enabled]);
  const onBroken = useCallback(() => {
    if (retried) {
      setFailed(true);
      return;
    }
    setRetried(true);
    links.delete(file.uuid);
    fetchLink(api, file).then(setUrl, () => setFailed(true));
  }, [api, file, retried]);
  return { url, failed, onBroken };
}

const download = async (api: ViewerApi, file: FileDto) => {
  const url = await fetchLink(api, file, true);
  // Storage answers a download with Content-Disposition: attachment, so the page stays.
  window.location.assign(url);
};

function Caption({ file }: { file: FileDto }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 px-3 py-2 text-caption">
      <span className="min-w-0 truncate font-semibold text-fg-2" title={fileTitle(file)}>{fileTitle(file)}</span>
      <span className="shrink-0 text-fg-3 tabular-nums">{formatBytes(file.size_bytes)}</span>
    </div>
  );
}

/**
 * One file of a test case, bug or run: a picture, a video player (loaded when asked), or a
 * download for traces, logs and documents. Files the app has not uploaded yet say so.
 */
export function FilePreview({ api, file, compact }: { api: ViewerApi; file: FileDto; compact?: boolean }) {
  const view = fileView(file);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const image = useLink(api, file, view === 'image');
  const video = useLink(api, file, view === 'video' && playing);

  const box = cx('overflow-hidden rounded-card border border-line bg-surface-2', compact ? 'w-56' : 'w-full');
  // Every picture and video gets the same area, so tiles side by side line up whatever their shape
  // (phone screenshots are tall, desktop ones wide).
  const area = compact ? 'h-36' : 'h-80';

  if (!file.uploaded) {
    return (
      <div className={box}>
        <div className={cx('flex items-center justify-center px-4 text-center text-caption text-fg-3', area)}>Not uploaded from the app yet</div>
        <Caption file={file} />
      </div>
    );
  }

  if (view === 'image') {
    return (
      <figure className={box}>
        {image.url && !image.failed ? (
          <a href={image.url} target="_blank" rel="noopener noreferrer" title="Open full size" className="block bg-surface-3">
            <img src={image.url} alt={fileTitle(file)} loading="lazy" onError={image.onBroken}
              className={cx('w-full object-contain', area)} />
          </a>
        ) : (
          <div className={cx('flex items-center justify-center text-caption text-fg-3', area)}>
            {image.failed ? "This picture can't be shown right now" : <Spinner size={18} />}
          </div>
        )}
        <figcaption><Caption file={file} /></figcaption>
      </figure>
    );
  }

  if (view === 'video') {
    return (
      <figure className={box}>
        {playing && video.url && !video.failed ? (
          <video src={video.url} controls autoPlay preload="metadata" onError={video.onBroken} className={cx('w-full bg-black', area)}>
            <track kind="captions" />
          </video>
        ) : (
          <button type="button" onClick={() => setPlaying(true)} disabled={playing && !video.failed}
            className={cx('flex w-full items-center justify-center gap-2 bg-surface-3 text-body-s font-semibold text-fg-2 hover:text-fg', area)}>
            {playing && !video.failed ? <Spinner size={18} /> : <><Play size={18} />{video.failed ? "Can't play it right now. Try again" : 'Play video'}</>}
          </button>
        )}
        <figcaption><Caption file={file} /></figcaption>
      </figure>
    );
  }

  return (
    <div className={cx(box, 'flex items-center gap-3 p-3')}>
      <FileText size={20} aria-hidden="true" className="shrink-0 text-fg-3" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-body-s font-semibold" title={fileTitle(file)}>{fileTitle(file)}</div>
        <div className="text-caption text-fg-3">{FILE_KIND_LABEL[file.kind] ?? 'File'} · {formatBytes(file.size_bytes)}{error && ' · try again'}</div>
      </div>
      <Button size="sm" variant="outline" loading={busy} icon={file.kind === 'report' ? <ExternalLink size={16} /> : <Download size={16} />}
        onClick={() => {
          setBusy(true);
          setError(false);
          download(api, file).catch(() => setError(true)).finally(() => setBusy(false));
        }}>
        Download
      </Button>
    </div>
  );
}

/** Files in a grid: pictures and videos side by side, downloads below them. */
export function FileGrid({ api, files }: { api: ViewerApi; files: FileDto[] }) {
  const media = files.filter((f) => fileView(f) !== 'download');
  const other = files.filter((f) => fileView(f) === 'download');
  return (
    <div className="grid gap-3">
      {media.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {media.map((f) => <FilePreview key={f.uuid} api={api} file={f} />)}
        </div>
      )}
      {other.map((f) => <FilePreview key={f.uuid} api={api} file={f} />)}
    </div>
  );
}
