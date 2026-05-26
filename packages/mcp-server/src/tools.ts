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
        'Run a .mob DSL script on a device. Returns a RunResult with the per-step trace. ' +
        'Use this to drive the UI — steps include open_app, tap, swipe, input_text, press_key, ' +
        'wait_for, observe (captures the UI tree), assert_exists, assert_text. ' +
        'IMPORTANT: pass `script` as a JSON OBJECT, NOT as a string. ' +
        'Example: { "version": 1, "name": "step", "steps": [{ "action": "open_app", "package": "com.x" }] }',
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
    {
      name: 'test_list_projects',
      description: 'List on-disk .mob test projects and their test names.',
      inputShape: {},
      handler: async () => text(await api.listProjects()),
    },
    {
      name: 'test_run',
      description: 'Run a stored .mob test by project id and test name on a device.',
      inputShape: {
        ...deviceId,
        projectId: z.string().describe('the test project id'),
        testName: z.string().describe('the .mob test name (without extension)'),
      },
      handler: async (a) =>
        text(await api.runTest(a.projectId as string, a.testName as string, a.deviceId as string)),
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
