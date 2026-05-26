import { z, type ZodRawShape } from 'zod';
import type { ApiClient } from './api-client.js';

export interface McpContent {
  type: 'text' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

export interface McpResult {
  content: McpContent[];
}

export interface McpToolDef {
  name: string;
  description: string;
  inputShape: ZodRawShape;
  handler: (args: Record<string, unknown>) => Promise<McpResult>;
}

const text = (value: unknown): McpResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

const image = (png: Buffer): McpResult => ({
  content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }],
});

const deviceId = { deviceId: z.string().describe('adb device serial') };

/** Builds the MobPilot MCP tool set, bound to an ApiClient. */
export function buildTools(api: ApiClient): McpToolDef[] {
  return [
    {
      name: 'list_devices',
      description: 'List connected Android devices and emulators.',
      inputShape: {},
      handler: async () => text(await api.listDevices()),
    },
    {
      name: 'get_device',
      description: 'Get details for one device by serial.',
      inputShape: deviceId,
      handler: async (a) => text(await api.getDevice(a.deviceId as string)),
    },
    {
      name: 'start_bridge',
      description: 'Start the automation bridge on a device (required before automation).',
      inputShape: deviceId,
      handler: async (a) => text(await api.startBridge(a.deviceId as string)),
    },
    {
      name: 'stop_bridge',
      description: 'Stop the automation bridge on a device.',
      inputShape: deviceId,
      handler: async (a) => text(await api.stopBridge(a.deviceId as string)),
    },
    {
      name: 'get_screenshot',
      description: 'Capture a PNG screenshot of a device.',
      inputShape: deviceId,
      handler: async (a) => image(await api.screenshot(a.deviceId as string)),
    },
    {
      name: 'list_apps',
      description: 'List installed application package names on a device.',
      inputShape: deviceId,
      handler: async (a) => text(await api.listApps(a.deviceId as string)),
    },
    {
      name: 'install_app',
      description: 'Install an APK file onto a device.',
      inputShape: { ...deviceId, apkPath: z.string().describe('absolute path to the .apk') },
      handler: async (a) => text(await api.installApp(a.deviceId as string, a.apkPath as string)),
    },
    {
      name: 'uninstall_app',
      description: 'Uninstall an app from a device by package id.',
      inputShape: {
        ...deviceId,
        packageName: z.string().describe('the app package id to uninstall'),
      },
      handler: async (a) =>
        text(await api.uninstallApp(a.deviceId as string, a.packageName as string)),
    },
    {
      name: 'execute_dsl',
      description:
        'DEPRECATED — use write_script + run_script instead. ' +
        'Legacy .mob DSL execution kept for backward compatibility with old test projects. ' +
        'Returns a RunResult. Pass `script` as an object, not a JSON string.',
      inputShape: {
        ...deviceId,
        script: z
          .unknown()
          .describe('a .mob script OBJECT (version, name, steps) — NOT a JSON string'),
      },
      handler: async (a) => {
        // Be forgiving: if the agent passes the script as a JSON string, parse it.
        let script = a.script;
        if (typeof script === 'string') {
          try { script = JSON.parse(script); }
          catch {
            return text({ error: 'script must be a JSON object, not a JSON string. Re-call with script as an object literal.' });
          }
        }
        return text(await api.executeDsl(a.deviceId as string, script));
      },
    },
    {
      name: 'visual_diff',
      description:
        'Compare the current device screen against a Figma reference. Returns ' +
        '{ width, height, mismatchPixels, mismatchRatio, diffImageBase64 }. ' +
        'A mismatchRatio > 0.05 is a visual bug.',
      inputShape: {
        ...deviceId,
        fileKey: z.string().describe('Figma file key'),
        nodeId: z.string().describe('Figma node id of the reference frame'),
      },
      handler: async (a) =>
        text(
          await api.visualDiff(a.deviceId as string, {
            kind: 'figma',
            fileKey: a.fileKey as string,
            nodeId: a.nodeId as string,
          }),
        ),
    },
    // ─── New script-tab driven flow (Maestro + Playwright) ──────────────
    {
      name: 'write_script',
      description:
        'Write or replace the active flow script for the current QA session. ' +
        'The Script tab in MobPilot live-updates as you call this. ' +
        'For Mob projects pass language="yaml" (Maestro YAML). ' +
        'For Web projects pass language="javascript" (a Playwright JS snippet that uses `page` and optionally `log`). ' +
        'After writing, call run_script to execute.',
      inputShape: {
        projectId: z.string().describe('the QA project id'),
        sessionId: z.string().describe('the active session id'),
        content: z.string().describe('the full script body (replaces the previous one)'),
        language: z.enum(['yaml', 'javascript']).describe('"yaml" for Maestro, "javascript" for Playwright'),
      },
      handler: async (a) =>
        text(await api.writeScript(
          a.projectId as string,
          a.sessionId as string,
          a.content as string,
          a.language as 'yaml' | 'javascript',
        )),
    },
    {
      name: 'run_script',
      description:
        'Run the active flow script via the right runner. ' +
        'For Mob projects this spawns `maestro test`; for Web projects it executes the Playwright JS against the live browser. ' +
        'Returns { passed, output, durationMs }.',
      inputShape: {
        projectId: z.string().describe('the QA project id'),
        sessionId: z.string().describe('the active session id'),
        platform: z.enum(['Mob', 'Web']).describe('"Mob" routes to Maestro, "Web" to Playwright'),
        deviceId: z.string().optional().describe('Android device serial (Mob only)'),
        startUrl: z.string().optional().describe('URL to load before running (Web only)'),
      },
      handler: async (a) =>
        text(await api.runScript(
          a.projectId as string,
          a.sessionId as string,
          {
            platform: a.platform as 'Mob' | 'Web',
            ...(a.deviceId ? { deviceId: a.deviceId as string } : {}),
            ...(a.startUrl ? { startUrl: a.startUrl as string } : {}),
          },
        )),
    },
    {
      name: 'list_emulators',
      description: 'List installed Android Virtual Devices (AVDs).',
      inputShape: {},
      handler: async () => text(await api.listEmulators()),
    },
    {
      name: 'start_emulator',
      description: 'Launch an Android emulator by AVD name.',
      inputShape: { name: z.string().describe('the AVD name') },
      handler: async (a) => text(await api.startEmulator(a.name as string)),
    },
  ];
}
