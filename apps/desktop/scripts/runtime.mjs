// Manages apps/desktop/runtime — the Appium + WebdriverIO + Playwright Test
// runtime shipped next to app.asar (extraResources) and executed with
// Electron's Node, plus go-ios for iPhones. Usage:
//   node scripts/runtime.mjs install           # dev: host-platform install if needed
//   node scripts/runtime.mjs prepare <linux|win32>  # clean install for a target + prune
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime');
const marker = join(root, 'node_modules', '.mobpilot-platform');
const [, , cmd, target = process.platform] = process.argv;

const current = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : '';
const stamp = (p) => `${p}:${statSync(join(root, 'package.json')).mtimeMs}`;

function install(platform) {
  console.log(`[runtime] installing for ${platform} in ${root}`);
  rmSync(join(root, 'node_modules'), { recursive: true, force: true });
  // Cross-target installs fetch the target's prebuilt binaries (@esbuild/win32-x64,
  // @img/sharp-win32-x64); their postinstall checks would run them on this host.
  // Linux packages marked "libc": ["glibc"] (@agent-browser/cli-linux-x64-gnu, @img/sharp-linux-x64)
  // are skipped unless the target's libc is named: Windows has none.
  const libc = platform === 'linux' ? ' --libc=glibc' : '';
  const flags = platform === process.platform ? '' : ` --os=${platform} --cpu=x64${libc} --ignore-scripts`;
  execSync(`npm install --no-workspaces --omit=dev --no-audit --no-fund --no-package-lock${flags}`, { cwd: root, stdio: 'inherit' });
  writeFileSync(marker, stamp(platform));
}

/** Removes files never needed at runtime. Typical saving: ~40%. */
function prune() {
  let removed = 0;
  const drop = (p) => { try { const s = statSync(p); removed += s.isDirectory() ? 0 : s.size; rmSync(p, { recursive: true, force: true }); } catch { /* gone */ } };
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (['typescript', '@types', 'docs', 'example', 'examples', '.github', 'benchmark'].includes(e.name) && dir.endsWith('node_modules')) { drop(p); continue; }
        walk(p);
      } else if (/\.(map|md|markdown|d\.ts|d\.mts|d\.cts|tsbuildinfo)$/i.test(e.name) && !/^license/i.test(e.name)) {
        drop(p);
      }
    }
  };
  walk(join(root, 'node_modules'));
  console.log(`[runtime] pruned ~${Math.round(removed / 1e6)} MB of files`);
}

// ─── go-ios ──────────────────────────────────────────────────────────────────
// go-ios (MIT, https://github.com/danielpaulus/go-ios) is how MobPilot reaches iPhones over USB. Only the
// target's binary is taken from the npm package, after the tarball matches the registry's integrity hash.
// It is not an npm dependency: the package's install script moves the binary into the global npm folder of
// the machine that installs it.
const GO_IOS = {
  version: '1.3.2',
  url: 'https://registry.npmjs.org/go-ios/-/go-ios-1.3.2.tgz',
  integrity: 'sha512-ZLTL7D2NxKtgAUK3NOLOP5bk3iqkRbAvSojH+bMD7B3qZM2j9GxT8WyRbw4+H5T6YPgHxeph1uZcn1m5Ty/InA==',
  binaries: {
    'win32-x64': 'package/dist/go-ios-windows-amd64_windows_amd64/ios.exe',
    'linux-x64': 'package/dist/go-ios-linux-amd64_linux_amd64/ios',
    'linux-arm64': 'package/dist/go-ios-linux-arm64_linux_arm64/ios',
    'darwin-x64': 'package/dist/go-ios-darwin-amd64_darwin_amd64/ios',
    'darwin-arm64': 'package/dist/go-ios-darwin-arm64_darwin_arm64/ios',
  },
};
const GO_IOS_LICENSE = `MIT License

Copyright (c) 2019 danielpaulus

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

async function goIos(platform, arch) {
  const target = `${platform}-${arch}`;
  const member = GO_IOS.binaries[target];
  if (!member) { console.log(`[go-ios] no build for ${target}; skipped`); return; }
  const dir = join(root, 'go-ios');
  const exe = platform === 'win32' ? 'ios.exe' : 'ios';
  const goMarker = join(dir, '.installed');
  const goStamp = `${GO_IOS.version}:${target}`;
  if (existsSync(goMarker) && readFileSync(goMarker, 'utf8').trim() === goStamp && existsSync(join(dir, exe))) { console.log('[go-ios] up to date'); return; }
  console.log(`[go-ios] downloading go-ios ${GO_IOS.version} (57 MB) for ${target}…`);
  const res = await fetch(GO_IOS.url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${GO_IOS.url}: HTTP ${res.status}`);
  const tgz = Buffer.from(await res.arrayBuffer());
  const got = `sha512-${createHash('sha512').update(tgz).digest('base64')}`;
  if (got !== GO_IOS.integrity) throw new Error(`go-ios ${GO_IOS.version}: integrity ${got} does not match the pinned ${GO_IOS.integrity}`);
  // A fresh, empty folder; only the one binary is extracted from the tarball.
  const work = mkdtempSync(join(tmpdir(), 'mobpilot-go-ios-'));
  try {
    writeFileSync(join(work, 'go-ios.tgz'), tgz);
    // Windows' own tar (bsdtar) reads .tgz; a GNU tar on PATH (Git Bash) would take C:\ for a remote host.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    execFileSync(tar, ['-xzf', join(work, 'go-ios.tgz'), '-C', work, member], { stdio: 'inherit' });
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(work, ...member.split('/')), join(dir, exe));
    if (platform !== 'win32') chmodSync(join(dir, exe), 0o755);
    writeFileSync(join(dir, 'LICENSE'), GO_IOS_LICENSE);
    writeFileSync(join(dir, 'README.txt'), `go-ios ${GO_IOS.version} (https://github.com/danielpaulus/go-ios, MIT licence, see LICENSE): MobPilot uses it to reach iPhones over USB. Installed by apps/desktop/scripts/runtime.mjs from the npm package, checked against the registry's integrity hash.\n`);
    writeFileSync(goMarker, goStamp);
    console.log(`[go-ios] installed ${exe} in ${dir}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (cmd === 'install') {
  if (current === stamp(process.platform)) console.log('[runtime] up to date');
  else install(process.platform);
  await goIos(process.platform, process.arch);
} else if (cmd === 'prepare') {
  install(target);
  prune();
  // agent-browser (the default web driver) runs its platform package's binary; a release without it can't test websites.
  const browserBin = target === 'win32'
    ? join(root, 'node_modules', '@agent-browser', 'cli-win32-x64-msvc', 'bin', 'agent-browser.exe')
    : join(root, 'node_modules', '@agent-browser', `cli-${target}-x64-gnu`, 'bin', 'agent-browser');
  if (!existsSync(browserBin)) {
    console.error(`[runtime] missing ${browserBin}: the ${target} agent-browser binary was not installed`);
    process.exit(1);
  }
  // Release builds are x64 (see the --cpu flag above).
  await goIos(target, target === process.platform ? process.arch : 'x64');
} else {
  console.error('usage: runtime.mjs install | prepare <linux|win32>');
  process.exit(1);
}
