import { describe, it, expect } from 'vitest';
import { AdbClient } from './adb/client';
import { fakeRunner, argsInclude, take } from './adb/test-utils';
import type { LineStreamer } from './adb/stream';
import { DeviceEngine } from './device-engine';

function engine(routes: Parameters<typeof fakeRunner>[0]): DeviceEngine {
  return new DeviceEngine(new AdbClient(fakeRunner(routes)));
}

describe('DeviceEngine.listDevices', () => {
  it('returns parsed devices from `adb devices -l`', async () => {
    const e = engine([
      {
        match: argsInclude('devices', '-l'),
        out: 'List of devices attached\nemulator-5554 device model:Pixel\n',
      },
    ]);
    const devices = await e.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0]!.id).toBe('emulator-5554');
  });
});

describe('DeviceEngine.getDevice', () => {
  it('combines getprop, wm size and wm density into a DeviceDetail', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'getprop'),
        out: '[ro.product.model]: [Pixel 7]\n[ro.product.manufacturer]: [Google]\n'
          + '[ro.build.version.release]: [14]\n[ro.build.version.sdk]: [34]\n',
      },
      { match: argsInclude('-s', 'EMU1', 'shell', 'wm', 'size'), out: 'Physical size: 1080x2400' },
      { match: argsInclude('-s', 'EMU1', 'shell', 'wm', 'density'), out: 'Physical density: 420' },
    ]);
    const d = await e.getDevice('EMU1');
    expect(d.model).toBe('Pixel 7');
    expect(d.manufacturer).toBe('Google');
    expect(d.androidVersion).toBe('14');
    expect(d.apiLevel).toBe(34);
    expect(d.screen).toEqual({ width: 1080, height: 2400, density: 420 });
  });
});

describe('DeviceEngine.screenshot', () => {
  it('returns raw PNG bytes from `exec-out screencap -p`', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]);
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'exec-out', 'screencap', '-p'), out: png },
    ]);
    expect(await e.screenshot('EMU1')).toEqual(png);
  });
});

describe('DeviceEngine.uiTree', () => {
  it('dumps and parses the UI hierarchy', async () => {
    const xml = '<hierarchy rotation="0"><node class="android.widget.Button" '
      + 'text="OK" bounds="[0,0][100,50]" clickable="true" enabled="true" '
      + 'focused="false" /></hierarchy>';
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'uiautomator', 'dump', '/dev/tty'), out: xml },
    ]);
    const root = await e.uiTree('EMU1');
    expect(root.children[0]!.text).toBe('OK');
    expect(root.children[0]!.clickable).toBe(true);
  });
});

describe('DeviceEngine gestures', () => {
  it('tap issues `input tap x y`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.tap('EMU1', 12, 34);
    expect(seen).toEqual(['-s', 'EMU1', 'shell', 'input', 'tap', '12', '34']);
  });

  it('swipe issues `input swipe` with a duration', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.swipe('EMU1', { x: 1, y: 2 }, { x: 3, y: 4 }, 250);
    expect(seen).toEqual(
      ['-s', 'EMU1', 'shell', 'input', 'swipe', '1', '2', '3', '4', '250'],
    );
  });

  it('pressKey maps a named key to its keyevent code', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.pressKey('EMU1', 'BACK');
    expect(seen).toEqual(['-s', 'EMU1', 'shell', 'input', 'keyevent', '4']);
  });

  it('inputText escapes spaces and issues `input text`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.inputText('EMU1', 'hello world');
    expect(seen).toEqual(['-s', 'EMU1', 'shell', 'input', 'text', 'hello%sworld']);
  });
});

describe('DeviceEngine.listApps', () => {
  it('parses `pm list packages` output, stripping the prefix', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'pm', 'list', 'packages'),
        out: 'package:com.android.settings\npackage:com.example.app\n',
      },
    ]);
    const apps = await e.listApps('EMU1');
    expect(apps).toEqual([
      { packageName: 'com.android.settings' },
      { packageName: 'com.example.app' },
    ]);
  });
});

describe('DeviceEngine app lifecycle', () => {
  it('installApp runs `install -r <apk>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.from('Success\n');
    }));
    await e.installApp('EMU1', '/tmp/app.apk');
    expect(seen).toEqual(['-s', 'EMU1', 'install', '-r', '/tmp/app.apk']);
  });

  it('killApp runs `am force-stop <pkg>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.killApp('EMU1', 'com.example.app');
    expect(seen).toEqual(
      ['-s', 'EMU1', 'shell', 'am', 'force-stop', 'com.example.app'],
    );
  });

  it('uninstallApp runs `uninstall <pkg>` with no shell', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.from('Success\n');
    }));
    await e.uninstallApp('EMU1', 'com.example.app');
    expect(seen).toEqual(['-s', 'EMU1', 'uninstall', 'com.example.app']);
  });

  it('launchApp runs the monkey LAUNCHER intent', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args;
      return Buffer.alloc(0);
    }));
    await e.launchApp('EMU1', 'com.example.app');
    expect(seen).toEqual([
      '-s', 'EMU1', 'shell', 'monkey', '-p', 'com.example.app',
      '-c', 'android.intent.category.LAUNCHER', '1',
    ]);
  });
});

describe('DeviceEngine bridge', () => {
  it('startBridge marks a device ready after uiautomator responds', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'uiautomator', 'dump', '/dev/tty'),
        out: '<hierarchy rotation="0"></hierarchy>',
      },
    ]);
    const status = await e.startBridge('EMU1');
    expect(status).toEqual({ deviceId: 'EMU1', ready: true });
    expect(e.bridgeStatus('EMU1').ready).toBe(true);
  });

  it('stopBridge clears the recorded status', async () => {
    const e = engine([
      {
        match: argsInclude('-s', 'EMU1', 'shell', 'uiautomator', 'dump', '/dev/tty'),
        out: '<hierarchy rotation="0"></hierarchy>',
      },
    ]);
    await e.startBridge('EMU1');
    e.stopBridge('EMU1');
    expect(e.bridgeStatus('EMU1').ready).toBe(false);
  });
});

describe('DeviceEngine.streamLogcat', () => {
  it('parses and filters logcat lines from the injected streamer', async () => {
    const lines = [
      '--------- beginning of main',
      '05-22 13:45:01.123  1234  1234 I ActivityManager: started',
      '05-22 13:45:02.456  1234  5678 E AndroidRuntime: crashed',
    ];
    const streamer: LineStreamer = async function* (args) {
      expect(args).toEqual(['-s', 'EMU1', 'logcat', '-v', 'threadtime']);
      for (const l of lines) yield l;
    };
    const e = new DeviceEngine(new AdbClient(fakeRunner([])), streamer);
    const got = await take(e.streamLogcat('EMU1', { level: 'E' }), 1);
    expect(got).toHaveLength(1);
    expect(got[0]!.level).toBe('E');
    expect(got[0]!.message).toBe('crashed');
  });
});

describe('DeviceEngine — port forwarding and stop emulator', () => {
  it('forwardPort runs `forward tcp:<local> tcp:<remote>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args; return Buffer.alloc(0);
    }));
    await e.forwardPort('EMU1', 8080, 9090);
    expect(seen).toEqual(['-s', 'EMU1', 'forward', 'tcp:8080', 'tcp:9090']);
  });

  it('reversePort runs `reverse tcp:<local> tcp:<remote>`', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args; return Buffer.alloc(0);
    }));
    await e.reversePort('EMU1', 8081, 9091);
    expect(seen).toEqual(['-s', 'EMU1', 'reverse', 'tcp:8081', 'tcp:9091']);
  });

  it('stopEmulator runs `emu kill` on the serial', async () => {
    let seen: string[] = [];
    const e = new DeviceEngine(new AdbClient(async (args) => {
      seen = args; return Buffer.alloc(0);
    }));
    await e.stopEmulator('emulator-5554');
    expect(seen).toEqual(['-s', 'emulator-5554', 'emu', 'kill']);
  });
});

describe('DeviceEngine metrics', () => {
  const cpuOut = '12% TOTAL: 8% user + 3.5% kernel';
  const batteryOut = 'level: 85\ntemperature: 320\n';
  const memOut = '   App Summary\n   TOTAL PSS:   152340   TOTAL RSS: 1\n';

  it('sampleMetrics combines cpu, battery and (with a package) memory', async () => {
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'cpuinfo'), out: cpuOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'battery'), out: batteryOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'meminfo'), out: memOut },
    ]);
    const sample = await e.sampleMetrics('EMU1', 'com.example.app');
    expect(sample.cpuPercent).toBe(12);
    expect(sample.batteryLevel).toBe(85);
    expect(sample.batteryTemperature).toBe(32);
    expect(sample.memoryMb).toBe(149);
    expect(typeof sample.timestamp).toBe('string');
  });

  it('sampleMetrics reports null memory when no package is given', async () => {
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'cpuinfo'), out: cpuOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'battery'), out: batteryOut },
    ]);
    const sample = await e.sampleMetrics('EMU1');
    expect(sample.memoryMb).toBeNull();
  });

  it('streamMetrics yields samples on the given interval', async () => {
    const e = engine([
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'cpuinfo'), out: cpuOut },
      { match: argsInclude('-s', 'EMU1', 'shell', 'dumpsys', 'battery'), out: batteryOut },
    ]);
    const got = await take(e.streamMetrics('EMU1', undefined, 5), 2);
    expect(got).toHaveLength(2);
    expect(got[0]!.cpuPercent).toBe(12);
  });
});
