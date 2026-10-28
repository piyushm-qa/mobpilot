import { existsSync } from 'node:fs';
import { join } from 'node:path';

const exe = (name: string): string => (process.platform === 'win32' ? `${name}.exe` : name);

let sdkRootOverride: string | undefined;

/** Sets the Android SDK root explicitly (from app settings); undefined = use env. */
export function setAndroidSdkRoot(root: string | undefined): void {
  sdkRootOverride = root && root.trim().length > 0 ? root.trim() : undefined;
}

/** The Android SDK root: settings override, then ANDROID_HOME, then ANDROID_SDK_ROOT. */
export function androidSdkRoot(): string | undefined {
  return sdkRootOverride ?? process.env['ANDROID_HOME'] ?? process.env['ANDROID_SDK_ROOT'];
}

/**
 * Resolves an SDK binary (`adb`, `emulator`) to an absolute path inside the SDK
 * when it exists there, otherwise falls back to the bare name so PATH lookup
 * still works. GUI launches (desktop entry, Start menu) often lack the shell PATH,
 * which is why the SDK location is preferred.
 */
export function sdkTool(tool: 'adb' | 'emulator'): string {
  const root = androidSdkRoot();
  if (root) {
    const sub = tool === 'adb' ? 'platform-tools' : 'emulator';
    const candidate = join(root, sub, exe(tool));
    if (existsSync(candidate)) return candidate;
  }
  return tool;
}
