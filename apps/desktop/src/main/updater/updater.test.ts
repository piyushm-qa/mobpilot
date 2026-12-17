import { createHash, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareVersions } from '@mobpilot/shared';
import { permitKey } from '../permit-fixtures';
import { trustedKeys } from '../permit';
import { checkOffer, parseOffer, type ReleaseOffer } from './release';
import { download, DownloadError, FREE_MARGIN } from './download';
import { Updater, type ApplyResult } from './updater';
import { aptCommand, detectInstall, windowsInstallerArgs } from './install';

const key = permitKey();
const other = permitKey();
const keys = trustedKeys([key.spki]);
const SERVER = 'http://192.168.1.20:8790';
const UUID = '0b6f2c64-4c2e-4f4e-9d0a-2f7f3f0a9c11';
const DOWNLOAD = `/api/app/releases/${UUID}/file`;
/** The cloud server's installer in Vercel Blob (apps/new_api/src/services/releaseBlob.ts). */
const BLOB_FILE = `https://abc123store.public.blob.vercel-storage.com/releases/${UUID}/AbCdEfGh12345678/MobPilot-Setup-4.1.1.exe`;

const sha512 = (b: Buffer) => createHash('sha512').update(b).digest('hex');
/** A small "installer": the bytes only matter for their size and SHA-512. */
const installer = (n = 50_000, seed = 7) => Buffer.from(Array.from({ length: n }, (_, i) => (i * seed) % 251));

function release(file: Buffer, over: Record<string, unknown> = {}, signer = key) {
  const manifest = JSON.stringify({
    v: 1, product: 'mobpilot', platform: 'win32', arch: 'x64', kind: 'nsis', version: '4.1.1',
    file: 'MobPilot-4.1.1-Setup-x64.exe', size: file.length, sha512: sha512(file), ...over,
  });
  const signature = sign(null, Buffer.from(manifest, 'utf8'), signer.privateKey).toString('base64');
  const m = JSON.parse(manifest) as { version: string; size: number; sha512: string };
  return {
    uuid: UUID, version: m.version, update_type: 'optional', notes: 'Faster bug reports', file_name: 'x.exe',
    size_bytes: m.size, sha512: m.sha512, manifest, signature, key_id: signer.kid, download_path: DOWNLOAD, published_at: '2026-12-16T10:00:00Z',
  };
}

const offerOf = (r: Record<string, unknown>) => parseOffer(r) as ReleaseOffer;
const build = { platform: 'win32', arch: 'x64', kind: 'nsis' as const, current: '4.1.0' };

describe('Versions', () => {
  it('compares part by part, with missing parts as 0', () => {
    expect(compareVersions('4.1.10', '4.1.9')).toBe(1);
    expect(compareVersions('4.1', '4.1.0')).toBe(0);
    expect(compareVersions('4.0.9', '4.1')).toBe(-1);
    expect(compareVersions('4.1.0-beta', '4.1.0')).toBeNull();
  });
});

describe('Checking an offer', () => {
  const file = installer();

  it('accepts a release signed with the release key, for this build, newer than this one', () => {
    const r = checkOffer(offerOf(release(file)), keys, build);
    expect(r.ok && r.manifest.version).toBe('4.1.1');
  });

  it('refuses a release signed with another key', () => {
    expect(checkOffer(offerOf(release(file, {}, other)), keys, build)).toEqual({ ok: false, reason: 'signature' });
  });

  it('refuses a manifest changed after signing', () => {
    const r = release(file);
    r.manifest = r.manifest.replace('"4.1.1"', '"4.1.2"');
    expect(checkOffer(offerOf(r), keys, build)).toEqual({ ok: false, reason: 'signature' });
  });

  it('refuses a release for another kind of computer', () => {
    expect(checkOffer(offerOf(release(file, { platform: 'linux', kind: 'deb', file: 'm.deb' })), keys, build)).toEqual({ ok: false, reason: 'wrong_build' });
  });

  it('refuses the running version or an older one, so an old release cannot be offered again', () => {
    expect(checkOffer(offerOf(release(file, { version: '4.1.0' })), keys, build)).toEqual({ ok: false, reason: 'not_newer' });
    expect(checkOffer(offerOf(release(file, { version: '4.0.9' })), keys, build)).toEqual({ ok: false, reason: 'not_newer' });
  });

  it('refuses when the server says another size or checksum than the signature', () => {
    expect(checkOffer(offerOf({ ...release(file), size_bytes: file.length + 1 }), keys, build)).toEqual({ ok: false, reason: 'mismatch' });
    expect(checkOffer(offerOf({ ...release(file), sha512: 'a'.repeat(128) }), keys, build)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('refuses a signed file name that leaves the download folder', () => {
    expect(checkOffer(offerOf(release(file, { file: '../MobPilot.exe' })), keys, build)).toEqual({ ok: false, reason: 'manifest' });
    expect(checkOffer(offerOf(release(file, { file: 'MobPilot.msi' })), keys, build)).toEqual({ ok: false, reason: 'manifest' });
  });

  it('follows only a download path on the office server', () => {
    expect(parseOffer({ ...release(file), download_path: 'https://elsewhere.example/x.exe' })).toBeNull();
    expect(parseOffer({ ...release(file), download_path: `//elsewhere.example${DOWNLOAD}` })).toBeNull();
  });

  it('takes a download address only from a release folder in Vercel Blob', () => {
    expect(offerOf({ ...release(file), download_url: BLOB_FILE }).downloadUrl).toBe(BLOB_FILE);
    expect(offerOf(release(file)).downloadUrl).toBeNull();
    const store = 'https://abc123store.public.blob.vercel-storage.com';
    for (const bad of [
      BLOB_FILE.replace('https:', 'http:'),
      `https://elsewhere.example/releases/${UUID}/AbCdEfGh12345678/m.exe`,
      `https://abc123store.public.blob.vercel-storage.com.elsewhere.example/releases/${UUID}/AbCdEfGh12345678/m.exe`,
      `${store}/downloads/4.0.0/Mobpilot_v4-Setup-x64.exe`,
      `${store}/releases/${UUID}/AbCdEfGh12345678/../../m.exe`,
      `${store}/releases/${UUID}/short/m.exe`,
      `${BLOB_FILE}?download=1`,
      `https://user@abc123store.public.blob.vercel-storage.com/releases/${UUID}/AbCdEfGh12345678/m.exe`,
      42,
    ]) {
      // The offer stays usable through the server's own download path.
      expect(offerOf({ ...release(file), download_url: bad })).toMatchObject({ downloadUrl: null, downloadPath: DOWNLOAD });
    }
  });
});

/** The office server: the update check and the installer download, with Range like express's sendFile. */
function fakeOffice(opts: { file: Buffer; release?: Record<string, unknown> | null; status?: string }) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const state = { ...opts, down: false, cutAt: null as number | null, ignoreRange: false, corrupt: false };
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, headers });
    if (state.down) throw new TypeError('fetch failed');
    if (url === `${SERVER}/api/app/update`) {
      const status = state.status ?? (state.release ? 'update_available' : 'up_to_date');
      return Response.json({ meta: { success: true }, data: { status, release: state.release ?? null, checked_at: new Date().toISOString() } });
    }
    if (url === `${SERVER}${DOWNLOAD}` || url === BLOB_FILE) {
      let body = state.corrupt ? Buffer.from(state.file).fill(1, 100, 101) : state.file;
      const m = /^bytes=(\d+)-$/.exec(headers['range'] ?? '');
      const same = headers['if-range'] === `"${sha512(state.file).slice(0, 64)}"`;
      // Blob's CDN has no ETag of ours: it honours a plain Range, and an If-Range would not match.
      const honour = url === BLOB_FILE ? headers['if-range'] === undefined : same;
      let status = 200;
      const h = new Headers();
      if (m && honour && !state.ignoreRange) {
        const from = Number(m[1]);
        h.set('content-range', `bytes ${from}-${body.length - 1}/${body.length}`);
        body = body.subarray(from);
        status = 206;
      }
      if (state.cutAt !== null) {
        // The connection drops after cutAt bytes.
        const cut = body.subarray(0, state.cutAt);
        let sent = false;
        const stream = new ReadableStream({ pull(c) { if (sent) c.error(new Error('socket hang up')); else { sent = true; c.enqueue(new Uint8Array(cut)); } } });
        return new Response(stream, { status, headers: h });
      }
      return new Response(new Uint8Array(body), { status, headers: h });
    }
    return new Response('not found', { status: 404 });
  });
  return { state, calls, fetch: fetchImpl as unknown as typeof fetch };
}

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mp-update-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('Downloading', () => {
  const file = installer();
  const dest = () => join(dir, '4.1.1', 'MobPilot-4.1.1-Setup-x64.exe');
  const run = (office: ReturnType<typeof fakeOffice>, over: Partial<Parameters<typeof download>[0]> = {}) =>
    download({ url: `${SERVER}${DOWNLOAD}`, dest: dest(), size: file.length, sha512: sha512(file), fetch: office.fetch, freeBytes: async () => null, ...over });

  it('writes the file under its name only once its checksum matches', async () => {
    const office = fakeOffice({ file });
    await run(office);
    expect(sha512(await readFile(dest()))).toBe(sha512(file));
    expect(existsSync(`${dest()}.part`)).toBe(false);
  });

  it('carries on from where a dropped download stopped', async () => {
    const office = fakeOffice({ file });
    office.state.cutAt = 20_000;
    await expect(run(office)).rejects.toMatchObject({ code: 'network' });
    expect((await readFile(`${dest()}.part`)).length).toBe(20_000);
    office.state.cutAt = null;
    await run(office);
    const last = office.calls.at(-1)!;
    expect(last.headers['range']).toBe('bytes=20000-');
    expect(last.headers['if-range']).toBe(`"${sha512(file).slice(0, 64)}"`);
    expect(sha512(await readFile(dest()))).toBe(sha512(file));
  });

  it('starts again when the server sends the whole file instead of the rest', async () => {
    const office = fakeOffice({ file });
    office.state.cutAt = 20_000;
    await expect(run(office)).rejects.toBeInstanceOf(DownloadError);
    office.state.cutAt = null;
    office.state.ignoreRange = true;
    await run(office);
    expect(sha512(await readFile(dest()))).toBe(sha512(file));
  });

  it('deletes a download that does not match its signature', async () => {
    const office = fakeOffice({ file });
    office.state.corrupt = true;
    await expect(run(office)).rejects.toMatchObject({ code: 'corrupt' });
    expect(existsSync(dest())).toBe(false);
    expect(existsSync(`${dest()}.part`)).toBe(false);
  });

  it('stops a download larger than the signed size', async () => {
    const office = fakeOffice({ file: Buffer.concat([file, Buffer.alloc(10)]) });
    await expect(run(office)).rejects.toMatchObject({ code: 'corrupt' });
    expect(existsSync(`${dest()}.part`)).toBe(false);
  });

  it('resumes a Blob file with Range alone, and still checks it against the signature', async () => {
    const office = fakeOffice({ file });
    office.state.cutAt = 20_000;
    await expect(run(office, { url: BLOB_FILE, ifRange: false })).rejects.toMatchObject({ code: 'network' });
    office.state.cutAt = null;
    await run(office, { url: BLOB_FILE, ifRange: false });
    const last = office.calls.at(-1)!;
    expect(last.url).toBe(BLOB_FILE);
    expect(last.headers['range']).toBe('bytes=20000-');
    expect(last.headers['if-range']).toBeUndefined();
    expect(sha512(await readFile(dest()))).toBe(sha512(file));

    await rm(dest());
    office.state.corrupt = true;
    await expect(run(office, { url: BLOB_FILE, ifRange: false })).rejects.toMatchObject({ code: 'corrupt' });
    expect(existsSync(dest())).toBe(false);
  });

  it('does not start without room on the disk', async () => {
    const office = fakeOffice({ file });
    await expect(run(office, { freeBytes: async () => file.length + FREE_MARGIN - 1 })).rejects.toMatchObject({ code: 'disk_full' });
    expect(office.calls).toHaveLength(0);
  });
});

describe('Updater', () => {
  const file = installer();
  const applied: { file: string; version: string }[] = [];
  let answer: ApplyResult;
  const make = (office: ReturnType<typeof fakeOffice>, over: Partial<ConstructorParameters<typeof Updater>[0]> = {}) => new Updater({
    server: () => SERVER, keys, current: '4.1.0', platform: 'win32', arch: 'x64', kind: 'nsis', dir,
    fetch: office.fetch, freeBytes: async () => null, now: () => 1_000,
    apply: async (f, m) => { applied.push({ file: f, version: m.version }); return answer; },
    ...over,
  });
  /** Waits for the download the check started. */
  const settled = async (u: Updater) => vi.waitFor(() => expect(['ready', 'failed']).toContain(u.view().status));

  beforeEach(() => { applied.length = 0; answer = { kind: 'quitting' }; });

  it('sends this build to the check and says up to date', async () => {
    const office = fakeOffice({ file, release: null });
    const v = await make(office).check();
    expect(v).toMatchObject({ status: 'idle', checking: false, checkedAt: 1_000 });
    expect(office.calls[0]!.headers).toMatchObject({ 'x-client-platform': 'win32', 'x-client-arch': 'x64', 'x-client-version': '4.1.0' });
  });

  it('downloads a newer release, then installs it only when asked', async () => {
    const office = fakeOffice({ file, release: release(file, {}) });
    const u = make(office);
    await u.check();
    await settled(u);
    expect(u.view()).toMatchObject({ status: 'ready', offer: { version: '4.1.1', required: false, notes: 'Faster bug reports' } });
    expect(applied).toHaveLength(0);
    await u.install();
    expect(applied).toEqual([{ file: join(dir, '4.1.1', 'MobPilot-4.1.1-Setup-x64.exe'), version: '4.1.1' }]);
    // Written before quitting, so the next start can say whether it worked.
    expect(JSON.parse(await readFile(join(dir, 'pending-update.json'), 'utf8'))).toMatchObject({ version: '4.1.1', from: '4.1.0' });
  });

  it('downloads from the Blob address the cloud server names, not from the server', async () => {
    const office = fakeOffice({ file, release: { ...release(file), download_url: BLOB_FILE } });
    const u = make(office);
    await u.check();
    await settled(u);
    expect(u.view().status).toBe('ready');
    expect(office.calls.map((c) => c.url)).toContain(BLOB_FILE);
    expect(office.calls.some((c) => c.url === `${SERVER}${DOWNLOAD}`)).toBe(false);
  });

  it('marks a required update', async () => {
    const office = fakeOffice({ file, release: { ...release(file), update_type: 'required' }, status: 'update_required' });
    const u = make(office);
    await u.check();
    expect(u.view().offer?.required).toBe(true);
  });

  it('ignores an update signed with another key, and downloads nothing', async () => {
    const office = fakeOffice({ file, release: release(file, {}, other) });
    const v = await make(office).check();
    expect(v.status).toBe('failed');
    expect(v.problem).toMatch(/isn't signed with the MobPilot release key/);
    expect(v.offer).toBeUndefined();
    expect(office.calls.some((c) => c.url.endsWith('/file'))).toBe(false);
  });

  it('checks the file again before installing, and deletes it when it changed on disk', async () => {
    const office = fakeOffice({ file, release: release(file) });
    const u = make(office);
    await u.check();
    await settled(u);
    await writeFile(join(dir, '4.1.1', 'MobPilot-4.1.1-Setup-x64.exe'), Buffer.from('not the installer'));
    const v = await u.install();
    expect(v.status).toBe('failed');
    expect(applied).toHaveLength(0);
    expect(existsSync(join(dir, '4.1.1', 'MobPilot-4.1.1-Setup-x64.exe'))).toBe(false);
  });

  it('shows the terminal command when Ubuntu could not install it, and can try again', async () => {
    answer = { kind: 'manual', command: aptCommand('/home/a/.config/MobPilot/updates/4.1.1/m.deb') };
    const office = fakeOffice({ file, release: release(file) });
    const u = make(office);
    await u.check();
    await settled(u);
    const v = await u.install();
    expect(v).toMatchObject({ status: 'ready', manual: { command: "sudo apt install '/home/a/.config/MobPilot/updates/4.1.1/m.deb'" } });
    expect(existsSync(join(dir, 'pending-update.json'))).toBe(false);
  });

  it('keeps a downloaded update when the server is out of reach', async () => {
    const office = fakeOffice({ file, release: release(file) });
    const u = make(office);
    await u.check();
    await settled(u);
    office.state.down = true;
    expect((await u.check()).status).toBe('ready');
  });

  it('gives a copy that cannot install itself the download page', async () => {
    const office = fakeOffice({ file, release: release(file) });
    const v = await make(office, { kind: null }).check();
    expect(v).toMatchObject({ status: 'ready', manual: { download: `${SERVER}/download` } });
    expect(office.calls.some((c) => c.url.endsWith('/file'))).toBe(false);
  });

  it('removes older downloads once up to date', async () => {
    const office = fakeOffice({ file, release: release(file) });
    const u = make(office);
    await u.check();
    await settled(u);
    office.state.release = null;
    await u.check();
    expect(await readdir(dir)).toEqual([]);
  });

  it('is off without a release key or a server', async () => {
    const office = fakeOffice({ file, release: release(file) });
    expect((await make(office, { keys: [] }).check()).status).toBe('unavailable');
    expect((await make(office, { server: () => '' }).check()).status).toBe('unavailable');
    expect(office.calls).toHaveLength(0);
  });

  it('says at the next start whether the update went in', async () => {
    const office = fakeOffice({ file, release: null });
    await writeFile(join(dir, 'pending-update.json'), JSON.stringify({ version: '4.1.0' }));
    const done = make(office);
    await done.readOutcome();
    expect(done.view().outcome).toEqual({ kind: 'updated', version: '4.1.0' });
    expect(existsSync(join(dir, 'pending-update.json'))).toBe(false);
    await writeFile(join(dir, 'pending-update.json'), JSON.stringify({ version: '4.1.1' }));
    const stuck = make(office);
    await stuck.readOutcome();
    expect(stuck.view().outcome).toEqual({ kind: 'not_finished', version: '4.1.1' });
    stuck.dismissOutcome();
    expect(stuck.view().outcome).toBeUndefined();
  });
});

describe('How this copy was installed', () => {
  const none = () => false;
  it('updates an NSIS install, never a portable or development copy', () => {
    const execPath = 'C:\\Users\\a\\AppData\\Local\\Programs\\MobPilot\\MobPilot.exe';
    const has = (p: string) => p.endsWith('Uninstall MobPilot.exe');
    expect(detectInstall({ platform: 'win32', execPath, env: {}, exists: has, packaged: true }).kind).toBe('nsis');
    expect(detectInstall({ platform: 'win32', execPath, env: { PORTABLE_EXECUTABLE_FILE: 'x' }, exists: has, packaged: true }).kind).toBeNull();
    expect(detectInstall({ platform: 'win32', execPath, env: {}, exists: has, packaged: false }).kind).toBeNull();
  });

  it('updates the .deb install, never an AppImage', () => {
    const has = (p: string) => p === '/var/lib/dpkg/info/mobpilot-desktop.list';
    expect(detectInstall({ platform: 'linux', execPath: '/opt/MobPilot/mobpilot-desktop', env: {}, exists: has, packaged: true }).kind).toBe('deb');
    expect(detectInstall({ platform: 'linux', execPath: '/opt/MobPilot/mobpilot-desktop', env: { APPIMAGE: '/x' }, exists: has, packaged: true }).kind).toBeNull();
    expect(detectInstall({ platform: 'linux', execPath: '/home/a/MobPilot/mobpilot-desktop', env: {}, exists: none, packaged: true }).kind).toBeNull();
  });

  it('installs for the same people as the copy installed now', () => {
    const env = { ProgramFiles: 'C:\\Program Files' };
    expect(windowsInstallerArgs('C:\\Program Files\\MobPilot\\MobPilot.exe', env)).toEqual(['--updated', '/S', '--force-run', '/allusers']);
    expect(windowsInstallerArgs('C:\\Users\\a\\AppData\\Local\\Programs\\MobPilot\\MobPilot.exe', env)).toEqual(['--updated', '/S', '--force-run', '/currentuser']);
  });

  it('quotes the path in the terminal command', () => {
    expect(aptCommand("/home/o'neil/m.deb")).toBe("sudo apt install '/home/o'\\''neil/m.deb'");
  });
});
