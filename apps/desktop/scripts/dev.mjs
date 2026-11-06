// Starts electron-vite in dev mode. Some shells (e.g. VS Code extension hosts) export
// ELECTRON_RUN_AS_NODE=1, which makes Electron start as plain Node and crash on `app`.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const env = { ...process.env };
if (env.ELECTRON_RUN_AS_NODE) {
  console.log('[mobpilot] ignoring inherited ELECTRON_RUN_AS_NODE for the dev app');
  delete env.ELECTRON_RUN_AS_NODE;
}

// electron-vite doesn't export its bin file, so locate the package folder from its main entry.
let pkgDir = dirname(createRequire(import.meta.url).resolve('electron-vite'));
while (!existsSync(join(pkgDir, 'package.json'))) pkgDir = dirname(pkgDir);
const cli = join(pkgDir, 'bin', 'electron-vite.js');
const child = spawn(process.execPath, [cli, 'dev', ...process.argv.slice(2)], { stdio: 'inherit', env });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
