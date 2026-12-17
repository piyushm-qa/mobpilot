import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Publishing to the cloud server: the panel asks for an upload token, puts the file into Blob,
 * then asks the server to check it. Blob and the server are fakes here.
 */

const put = vi.fn();
const api = vi.fn();
vi.mock('@vercel/blob/client', () => ({ put: (...args: unknown[]) => put(...args) }));
vi.mock('./http', () => ({ api: (...args: unknown[]) => api(...args) }));

const { uploadToBlob } = await import('./blobUpload');

const RELEASE = '/api/admin/releases/0b6c1a52-1a1e-4c55-9f43-6a0c2f1d9e11';
const TICKET = {
  token: 'vercel_blob_client_x',
  pathname: 'releases/0b6c1a52-1a1e-4c55-9f43-6a0c2f1d9e11/AbCdEfGhIjKlMnOp/MobPilot-Setup-4.3.0.exe',
  content_type: 'application/vnd.microsoft.portable-executable',
};
const file = new File(['MZ'], 'MobPilot-Setup-4.3.0.exe');

beforeEach(() => {
  put.mockReset();
  api.mockReset();
  api.mockImplementation(async (path: string) =>
    path.endsWith('/upload-token') ? { upload: TICKET } : { release: { uuid: 'r', uploaded: true } },
  );
});

describe('uploadToBlob()', () => {
  it('puts the file at the path and type the server allowed, then asks the server to check that path', async () => {
    put.mockResolvedValue({});
    const result = await uploadToBlob(RELEASE, file, () => {});
    expect(api.mock.calls[0]).toEqual([`${RELEASE}/upload-token`, { method: 'POST' }]);
    expect(put).toHaveBeenCalledTimes(1);
    const [pathname, body, options] = put.mock.calls[0]!;
    expect(pathname).toBe(TICKET.pathname);
    expect(body).toBe(file);
    expect(options).toMatchObject({ access: 'public', token: TICKET.token, multipart: true, contentType: TICKET.content_type });
    expect(api.mock.calls[1]).toEqual([`${RELEASE}/file/complete`, { method: 'POST', body: { pathname: TICKET.pathname } }]);
    expect(result.release.uploaded).toBe(true);
  });

  it('never shows 100% until the file is fully stored, then shows it once', async () => {
    const seen: number[] = [];
    put.mockImplementation(async (_p: string, _b: File, o: { onUploadProgress: (e: { loaded: number; total: number }) => void }) => {
      o.onUploadProgress({ loaded: 0, total: 0 });
      o.onUploadProgress({ loaded: 50, total: 100 });
      o.onUploadProgress({ loaded: 100, total: 100 });
    });
    await uploadToBlob(RELEASE, file, (f) => seen.push(f));
    expect(seen).toEqual([0, 0.5, 0.999, 1]);
  });

  it('says the upload stopped in plain words, and does not ask the server to check a file it never got', async () => {
    put.mockRejectedValue(new Error('network down'));
    await expect(uploadToBlob(RELEASE, file, () => {})).rejects.toThrow('The upload to file storage stopped (network down). Try again.');
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('reports a cancelled upload as cancelled', async () => {
    const controller = new AbortController();
    put.mockImplementation(async () => {
      controller.abort();
      throw new Error('aborted');
    });
    await expect(uploadToBlob(RELEASE, file, () => {}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(api).toHaveBeenCalledTimes(1);
  });
});
