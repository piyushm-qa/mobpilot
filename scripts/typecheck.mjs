// Type-checks every workspace package that has a tsconfig.json. Exits non-zero if any fail.
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
// apps/new_api and apps/new-website are not workspaces: each installs its own dependencies and has its own
// `npm run typecheck`, so the root check skips it.
const STANDALONE = new Set([join('apps', 'new_api'), join('apps', 'new-website')]);
const dirs = ['packages', 'apps'].flatMap((group) =>
  readdirSync(join(root, group), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(group, d.name)))
  .filter((dir) => !STANDALONE.has(dir));

let failed = 0;
for (const dir of dirs) {
  const config = join(root, dir, 'tsconfig.json');
  if (!existsSync(config)) continue;
  const r = spawnSync(process.execPath, [tsc, '-p', config, '--noEmit'], { cwd: root, encoding: 'utf8' });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${dir}`);
  if (!ok) console.log((r.stdout + r.stderr).trim());
}
process.exit(failed ? 1 : 0);
