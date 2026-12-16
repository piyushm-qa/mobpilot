// Packs dist/linux-unpacked into the MobPilot .deb, on any computer (electron-builder's deb target needs fpm,
// which Windows doesn't have). The layout is the one 4.0.0 shipped, so apt upgrades over it:
//   /opt/MobPilot/…                         the app (mobpilot-desktop, chrome-sandbox setuid root)
//   /usr/share/applications/mobpilot-desktop.desktop, /usr/share/icons/hicolor/512x512/apps/mobpilot-desktop.png
//   postinst: build/linux/after-install.sh; postrm removes /usr/bin/mobpilot-desktop
// Usage: node scripts/pack-deb.mjs [--unpacked dist/linux-unpacked] [--out dist] [--version 4.1.0 (default: package.json)]
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { closeSync, createReadStream, createWriteStream, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { gzipSync, createGzip } from 'node:zlib';
import { arg, fail, REPO } from './release-common.mjs';

const DESKTOP = join(REPO, 'apps/desktop');
const pkg = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'));
const unpacked = resolve(arg('unpacked') ?? join(DESKTOP, 'dist/linux-unpacked'));
const outDir = resolve(arg('out') ?? join(DESKTOP, 'dist'));
const version = arg('version') ?? pkg.version;
if (!/^\d{1,9}(\.\d{1,9}){0,3}$/.test(version)) fail(`"${version}" is not a release version (numbers and dots, like 4.1.0).`);
const PACKAGE = 'mobpilot-desktop';
const OPT = 'opt/MobPilot';
const EXE = 'mobpilot-desktop';
const MAINTAINER = 'Tushar Pankhaniya <mobile@webmobtech.com>';
const DESCRIPTION = `AI QA studio for Android apps and websites
 MobPilot is a desktop QA studio. Claude reads your project documents,
 asks you clarifying questions, plans the testing, explores your Android
 app (Appium/UiAutomator2) or website (Playwright), writes test cases,
 generates WebdriverIO and Playwright Test scripts, runs them, and files
 bugs with screenshots to ClickUp or Jira.`;
// electron-builder's list for Electron apps, plus pkexec so MobPilot can install its own updates.
const DEPENDS = 'libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0';
const RECOMMENDS = 'pkexec | policykit-1, libappindicator3-1';
/** Copied in from the Windows build machine; Linux finds its own (memory: v4 release). */
const LEAVE_OUT = [/^resources\/runtime\/whisper(\/|$)/, /^resources\/runtime\/faster-whisper(\/|$)/];

if (!existsSync(join(unpacked, EXE))) fail(`${unpacked} has no ${EXE}. Build it first: electron-builder --linux dir`);
if (!existsSync(join(unpacked, 'resources/linux/mobpilot-update.sh'))) fail('The build has no resources/linux/mobpilot-update.sh (electron-builder.yml linux.extraResources).');

// ─── tar (ustar; long paths in the prefix field, else a GNU long name: dpkg reads both, not PAX) ──

const MTIME = Math.floor(Date.now() / 1000);
const octal = (n, width) => `${n.toString(8).padStart(width - 1, '0')}\0`;

function header(name, { size = 0, mode, type, prefix = '' }) {
  const b = Buffer.alloc(512);
  b.write(name, 0, 100, 'utf8');
  b.write(prefix, 345, 155, 'utf8');
  b.write(octal(mode, 8), 100);
  b.write(octal(0, 8), 108);
  b.write(octal(0, 8), 116);
  b.write(octal(size, 12), 124);
  b.write(octal(MTIME, 12), 136);
  b.write('        ', 148);
  b.write(type, 156);
  b.write('ustar\0', 257);
  b.write('00', 263);
  b.write('root', 265);
  b.write('root', 297);
  let sum = 0;
  for (const byte of b) sum += byte;
  b.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return b;
}

/** Splits a path into the ustar prefix (≤155 bytes) and name (≤100 bytes) at a slash; null when it can't. */
function splitPath(path) {
  if (Buffer.byteLength(path) <= 100) return { prefix: '', name: path };
  const dir = path.endsWith('/');
  const body = dir ? path.slice(0, -1) : path;
  for (let i = body.lastIndexOf('/'); i > 0; i = body.lastIndexOf('/', i - 1)) {
    const prefix = body.slice(0, i);
    const name = body.slice(i + 1) + (dir ? '/' : '');
    if (Buffer.byteLength(name) > 100) return null;
    if (Buffer.byteLength(prefix) <= 155) return { prefix, name };
  }
  return null;
}

const pad = (n) => Buffer.alloc((512 - (n % 512)) % 512);

class TarWriter {
  constructor(out) { this.out = out; }
  async write(buf) { if (!this.out.write(buf)) await once(this.out, 'drain'); }
  async entry(path, opts) {
    const split = splitPath(path);
    if (split) { await this.write(header(split.name, { ...opts, prefix: split.prefix })); return; }
    // Too long for the prefix field: a GNU long-name entry carries the whole path first.
    const long = Buffer.from(`${path}\0`, 'utf8');
    await this.write(header('././@LongLink', { size: long.length, mode: 0o644, type: 'L' }));
    await this.write(Buffer.concat([long, pad(long.length)]));
    await this.write(header(Buffer.from(path).subarray(0, 100).toString('utf8').replace(/\uFFFD$/, ''), opts));
  }
  async dir(name) { await this.entry(name, { mode: 0o755, type: '5' }); }
  async file(name, path, mode, md5) {
    const size = statSync(path).size;
    await this.entry(name, { size, mode, type: '0' });
    const hash = createHash('md5');
    for await (const chunk of createReadStream(path)) { hash.update(chunk); await this.write(chunk); }
    await this.write(pad(size));
    md5.push(`${hash.digest('hex')}  ${name.replace(/^\.\//, '')}`);
    return size;
  }
  async buffer(name, data, mode, md5) {
    await this.entry(name, { size: data.length, mode, type: '0' });
    await this.write(Buffer.concat([data, pad(data.length)]));
    md5?.push(`${createHash('md5').update(data).digest('hex')}  ${name.replace(/^\.\//, '')}`);
    return data.length;
  }
  async end() { await this.write(Buffer.alloc(1024)); this.out.end(); await once(this.out, 'finish'); }
}

/** Executables get 0755: ELF binaries and scripts with a #! line. The build PC (Windows) keeps no modes. */
function modeOf(path, rel) {
  if (rel === 'chrome-sandbox') return 0o4755;
  const fd = openSync(path, 'r');
  const head = Buffer.alloc(4);
  const n = readSync(fd, head, 0, 4, 0);
  closeSync(fd);
  if (n >= 4 && head[0] === 0x7f && head.toString('latin1', 1, 4) === 'ELF') return 0o755;
  if (n >= 2 && head.toString('latin1', 0, 2) === '#!') return 0o755;
  return 0o644;
}

// ─── data.tar.xz ──────────────────────────────────────────────────────────────

const sevenZip = await (async () => {
  try {
    const p = (await import('7zip-bin')).default.path7za;
    return existsSync(p) ? p : null;
  } catch { return null; }
})();
const compression = sevenZip ? 'xz' : 'gz';
const dataName = `data.tar.${compression}`;
const tmp = join(outDir, `.pack-deb-${process.pid}`);
const dataPath = `${tmp}.${dataName}`;
const md5 = [];
let installedBytes = 0;
let files = 0;

console.log(`Packing ${unpacked} as ${PACKAGE} ${version} (${compression})…`);
let sink;
let compressor;
let dataFile;
if (sevenZip) {
  // 7-Zip reads the tar on stdin and writes the .xz; two threads keep this PC usable meanwhile.
  compressor = spawn(sevenZip, ['a', '-txz', '-mx=6', '-mmt=2', '-si', '-bso0', '-bsp0', dataPath], { stdio: ['pipe', 'inherit', 'inherit'] });
  sink = compressor.stdin;
} else {
  const gz = createGzip({ level: 9 });
  dataFile = createWriteStream(dataPath);
  gz.pipe(dataFile);
  sink = gz;
}
const tar = new TarWriter(sink);
await tar.dir('./');
for (const d of ['./opt/', `./${OPT}/`]) await tar.dir(d);

async function walk(dir, rel) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (LEAVE_OUT.some((re) => re.test(r))) continue;
    const full = join(dir, entry.name);
    if (lstatSync(full).isSymbolicLink()) fail(`${full} is a link; this packer copies files only.`);
    if (entry.isDirectory()) { await tar.dir(`./${OPT}/${r}/`); await walk(full, r); }
    else { installedBytes += await tar.file(`./${OPT}/${r}`, full, modeOf(full, r), md5); files++; }
  }
}
await walk(unpacked, '');

const desktopEntry = `[Desktop Entry]
Name=MobPilot
Exec=/${OPT}/${EXE} %U
Terminal=false
Type=Application
Icon=${PACKAGE}
StartupWMClass=MobPilot
Comment=AI QA studio for Android apps and websites
Categories=Development;Utility;
`;
for (const d of ['./usr/', './usr/share/', './usr/share/applications/']) await tar.dir(d);
installedBytes += await tar.buffer(`./usr/share/applications/${PACKAGE}.desktop`, Buffer.from(desktopEntry), 0o644, md5);
for (const d of ['./usr/share/icons/', './usr/share/icons/hicolor/', './usr/share/icons/hicolor/512x512/', './usr/share/icons/hicolor/512x512/apps/']) await tar.dir(d);
installedBytes += await tar.file(`./usr/share/icons/hicolor/512x512/apps/${PACKAGE}.png`, join(DESKTOP, 'build/icon.png'), 0o644, md5);
for (const d of ['./usr/share/doc/', `./usr/share/doc/${PACKAGE}/`]) await tar.dir(d);
const changelog = gzipSync(Buffer.from(`${PACKAGE} (${version}) stable; urgency=low\n\n  * MobPilot ${version}\n\n -- ${MAINTAINER}  ${new Date().toUTCString().replace('GMT', '+0000')}\n`), { level: 9 });
installedBytes += await tar.buffer(`./usr/share/doc/${PACKAGE}/changelog.gz`, changelog, 0o644, md5);
await tar.end();
if (compressor) {
  const [code] = await once(compressor, 'close');
  if (code !== 0) fail(`7-Zip stopped with code ${code}.`);
} else {
  await once(dataFile, 'close');
}

// ─── control.tar.gz ───────────────────────────────────────────────────────────

const control = `Package: ${PACKAGE}
Version: ${version}
License: unknown
Vendor: ${MAINTAINER}
Architecture: amd64
Maintainer: ${MAINTAINER}
Installed-Size: ${Math.ceil(installedBytes / 1024)}
Depends: ${DEPENDS}
Recommends: ${RECOMMENDS}
Section: devel
Priority: optional
Description: ${DESCRIPTION}
`;
const postinst = readFileSync(join(DESKTOP, 'build/linux/after-install.sh'), 'utf8').replace(/\r\n/g, '\n');
if (/\$\{/.test(postinst)) fail('build/linux/after-install.sh has a ${…} macro that only electron-builder fills in.');
const postrm = `#!/bin/bash

# Delete the link to the binary
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${EXE}' '/usr/bin/${EXE}'
else
    rm -f '/usr/bin/${EXE}'
fi
`;
const controlTarPath = `${tmp}.control.tar.gz`;
const gz = createGzip({ level: 9 });
const controlOut = createWriteStream(controlTarPath);
gz.pipe(controlOut);
const ctar = new TarWriter(gz);
await ctar.dir('./');
await ctar.buffer('./control', Buffer.from(control), 0o644);
await ctar.buffer('./md5sums', Buffer.from(`${md5.join('\n')}\n`), 0o644);
await ctar.buffer('./postinst', Buffer.from(postinst), 0o755);
await ctar.buffer('./postrm', Buffer.from(postrm), 0o755);
await ctar.end();
await once(controlOut, 'close');

// ─── ar ───────────────────────────────────────────────────────────────────────

const debPath = join(outDir, `MobPilot-${version}-amd64.deb`);
const partPath = `${debPath}.part`;
const out = createWriteStream(partPath);
const arHeader = (name, size) => {
  const h = `${name.padEnd(16)}${String(MTIME).padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(size).padEnd(10)}\`\n`;
  if (h.length !== 60) fail('ar header length');
  return Buffer.from(h, 'latin1');
};
async function member(name, path) {
  const size = statSync(path).size;
  out.write(arHeader(name, size));
  for await (const chunk of createReadStream(path)) if (!out.write(chunk)) await once(out, 'drain');
  if (size % 2) out.write('\n');
}
out.write('!<arch>\n');
out.write(arHeader('debian-binary', 4));
out.write('2.0\n');
await member('control.tar.gz', controlTarPath);
await member(dataName, dataPath);
out.end();
await once(out, 'close');
renameSync(partPath, debPath);
rmSync(controlTarPath, { force: true });
rmSync(dataPath, { force: true });
console.log(`Wrote ${debPath} (${(statSync(debPath).size / 1024 / 1024).toFixed(1)} MB, ${files} files)`);
