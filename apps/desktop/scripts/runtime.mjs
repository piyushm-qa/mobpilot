// Manages apps/desktop/runtime — the Appium + WebdriverIO + Playwright Test
// runtime shipped next to app.asar (extraResources) and executed with
// Electron's Node. Usage:
//   node scripts/runtime.mjs install           # dev: host-platform install if needed
//   node scripts/runtime.mjs prepare <linux|win32>  # clean install for a target + prune
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
  const flags = platform === process.platform ? '' : ` --os=${platform} --cpu=x64 --ignore-scripts`;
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

if (cmd === 'install') {
  if (current === stamp(process.platform)) console.log('[runtime] up to date');
  else install(process.platform);
} else if (cmd === 'prepare') {
  install(target);
  prune();
} else {
  console.error('usage: runtime.mjs install | prepare <linux|win32>');
  process.exit(1);
}
