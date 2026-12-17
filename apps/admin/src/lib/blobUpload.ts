import { put } from '@vercel/blob/client';
import { api } from './http';
import type { Release } from './types';

/*
 * The cloud server keeps installers in Vercel Blob. The file goes from this browser straight to
 * Blob, because a Vercel Function takes at most 4.5 MB per request:
 * 1. the server gives a one-hour token that allows only this release's path and signed size;
 * 2. the file is put into Blob in parts, with progress;
 * 3. the server reads it back and checks it against the signature file before it counts.
 */

interface UploadTicket {
  token: string;
  pathname: string;
  content_type: string;
}

export async function uploadToBlob(
  releasePath: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ release: Release }> {
  const { upload } = await api<{ upload: UploadTicket }>(`${releasePath}/upload-token`, { method: 'POST' });
  try {
    await put(upload.pathname, file, {
      access: 'public',
      token: upload.token,
      multipart: true,
      contentType: upload.content_type,
      abortSignal: signal,
      onUploadProgress: ({ loaded, total }) => onProgress(total ? Math.min(loaded / total, 0.999) : 0),
    });
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
    throw new Error(`The upload to file storage stopped (${error instanceof Error ? error.message : String(error)}). Try again.`);
  }
  onProgress(1);
  return api<{ release: Release }>(`${releasePath}/file/complete`, { method: 'POST', body: { pathname: upload.pathname } });
}
