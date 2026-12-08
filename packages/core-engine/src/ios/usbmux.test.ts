import { Server, connect, createServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseXmlPlist } from './profile';
import { Usbmux, networkPort, usbmuxFetch } from './usbmux';
import { WdaClient } from './wda';

const UDID = '00008030-001A35E80C42802E';
/** Apple's service on Windows reports newer UDIDs without the dash. */
const SERIAL = '00008030001A35E80C42802E';

type Plist = string | number | Plist[] | { [k: string]: Plist };

function xml(v: Plist): string {
  if (typeof v === 'number') return `<integer>${v}</integer>`;
  if (typeof v === 'string') return `<string>${v}</string>`;
  if (Array.isArray(v)) return `<array>${v.map(xml).join('')}</array>`;
  return `<dict>${Object.entries(v).map(([k, x]) => `<key>${k}</key>${xml(x)}`).join('')}</dict>`;
}

/** Writes a usbmuxd reply in two pieces, so the reader has to wait for the rest. */
function reply(sock: Socket, v: Plist): void {
  const body = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0">${xml(v)}</plist>`);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(16 + body.length, 0);
  head.writeUInt32LE(1, 4);
  head.writeUInt32LE(8, 8);
  head.writeUInt32LE(1, 12);
  sock.write(head);
  setTimeout(() => sock.write(body), 5);
}

interface Fake {
  port: number;
  connects: Record<string, unknown>[];
  requests: string[];
  devices: { id: number; serial: string; type: string }[];
  /** Device handles that answer "bad device" (stale after a re-plug). */
  stale: Set<number>;
  close: () => Promise<void>;
}

/** Apple's USB service on 127.0.0.1, with a phone whose port 8100 runs a tiny WebDriverAgent. */
async function fakeUsbmuxd(): Promise<Fake> {
  const fake: Fake = { port: 0, connects: [], requests: [], devices: [{ id: 7, serial: SERIAL, type: 'USB' }, { id: 9, serial: SERIAL, type: 'Network' }], stale: new Set(), close: async () => undefined };
  const sockets = new Set<Socket>();
  const server = createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    let buf = Buffer.alloc(0);
    let tunnel = false;
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (tunnel) {
        const text = buf.toString('latin1');
        const end = text.indexOf('\r\n\r\n');
        if (end < 0) return;
        const length = Number(/content-length: (\d+)/i.exec(text)?.[1] ?? 0);
        if (buf.length < end + 4 + length) return;
        fake.requests.push(text.slice(0, end + 4 + length));
        const path = text.split(' ')[1];
        const json = JSON.stringify(path === '/status' ? { value: { ready: true } } : { value: { sessionId: 'S1' }, sessionId: 'S1' });
        sock.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(json)}\r\nConnection: close\r\n\r\n${json}`);
        return;
      }
      if (buf.length < 16 || buf.length < buf.readUInt32LE(0)) return;
      const msg = parseXmlPlist(buf.subarray(16, buf.readUInt32LE(0)).toString('utf8'))!;
      buf = Buffer.alloc(0);
      if (msg.MessageType === 'ListDevices') {
        reply(sock, { DeviceList: fake.devices.map((d) => ({ DeviceID: d.id, MessageType: 'Attached', Properties: { ConnectionType: d.type, DeviceID: d.id, SerialNumber: d.serial } })) });
      } else if (msg.MessageType === 'Connect') {
        fake.connects.push(msg);
        const known = fake.devices.some((d) => d.id === msg.DeviceID) && !fake.stale.has(msg.DeviceID as number);
        const result = !known ? 2 : msg.PortNumber === networkPort(8100) ? 0 : 3;
        reply(sock, { MessageType: 'Result', Number: result });
        tunnel = result === 0;
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  fake.port = (server.address() as { port: number }).port;
  fake.close = () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); });
  return fake;
}

let fake: Fake | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await fake?.close();
  fake = undefined;
});

const muxFor = (port: number): Usbmux => new Usbmux(() => connect(port, '127.0.0.1'), 2000);

describe('Apple USB service (usbmux)', () => {
  it('puts the device port in network byte order', () => {
    expect(networkPort(8100)).toBe(0xa41f);
    expect(networkPort(62078)).toBe(0x7ef2);
  });

  it('lists phones and reaches WebDriverAgent over the cable, matching a UDID written without its dash', async () => {
    fake = await fakeUsbmuxd();
    const mux = muxFor(fake.port);
    expect(await mux.listDevices()).toEqual([
      { deviceId: 7, udid: SERIAL, connectionType: 'USB' },
      { deviceId: 9, udid: SERIAL, connectionType: 'Network' },
    ]);
    const res = await usbmuxFetch(mux, UDID, 8100)('http://127.0.0.1:8100/status');
    expect(await res.json()).toEqual({ value: { ready: true } });
    // The USB handle, never the Wi-Fi sync one; the port as usbmuxd wants it.
    expect(fake.connects).toEqual([expect.objectContaining({ MessageType: 'Connect', DeviceID: 7, PortNumber: 42015 })]);
  });

  it('works as the WebDriverAgent client\'s fetch: JSON bodies carry their length, and every connection closes', async () => {
    fake = await fakeUsbmuxd();
    const client = new WdaClient('http://127.0.0.1:8100', usbmuxFetch(muxFor(fake.port), UDID, 8100));
    expect(await client.ready()).toBe(true);
    await client.windowSize(); // opens a session first
    const body = JSON.stringify({ capabilities: { alwaysMatch: {} } });
    const session = fake.requests.find((r) => r.startsWith('POST /session '))!;
    expect(session.toLowerCase()).toContain(`content-length: ${Buffer.byteLength(body)}\r\n`);
    expect(session.toLowerCase()).toContain('connection: close\r\n');
    expect(session.endsWith(body)).toBe(true);
    expect(fake.requests).toHaveLength(3);
    expect(fake.connects).toHaveLength(3); // one connection per request
  });

  it('opens no port on this computer', async () => {
    fake = await fakeUsbmuxd();
    const listen = vi.spyOn(Server.prototype, 'listen');
    await usbmuxFetch(muxFor(fake.port), UDID, 8100)('http://127.0.0.1:8100/status');
    expect(listen).not.toHaveBeenCalled();
  });

  it('looks the phone up again when its handle went stale', async () => {
    fake = await fakeUsbmuxd();
    const f = usbmuxFetch(muxFor(fake.port), UDID, 8100);
    await f('http://127.0.0.1:8100/status');
    fake.stale.add(7);
    fake.devices = [{ id: 12, serial: SERIAL, type: 'USB' }];
    expect((await f('http://127.0.0.1:8100/status')).status).toBe(200);
    expect(fake.connects.map((c) => c.DeviceID)).toEqual([7, 7, 12]);
  });

  it('explains a closed port, a phone on Wi-Fi only, a missing phone and a missing service', async () => {
    fake = await fakeUsbmuxd();
    const mux = muxFor(fake.port);
    await expect(mux.connect(UDID, 9999)).rejects.toThrow('Nothing answered on port 9999 of the iPhone.');
    await expect(mux.connect('00008110-001A2C3E0E12801E', 8100)).rejects.toThrow(/not connected with a USB cable/);
    fake.devices = [{ id: 9, serial: SERIAL, type: 'Network' }];
    await expect(muxFor(fake.port).connect(UDID, 8100)).rejects.toThrow(/not connected with a USB cable/);
    const closedPort = fake.port;
    await fake.close();
    fake = undefined;
    await expect(muxFor(closedPort).listDevices()).rejects.toThrow(/Apple’s USB service is not running/);
  });

  it('stops waiting when the request is aborted', async () => {
    const silent = createServer(() => undefined); // accepts, never answers
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    const port = (silent.address() as { port: number }).port;
    try {
      const f = usbmuxFetch(new Usbmux(() => connect(port, '127.0.0.1'), 10_000), UDID, 8100);
      await expect(f('http://127.0.0.1:8100/status', { signal: AbortSignal.timeout(100) })).rejects.toThrow();
    } finally {
      silent.close();
    }
  });
});

describe('XML property lists', () => {
  it('keeps a "__proto__" key as plain data', () => {
    const v = parseXmlPlist('<plist><dict><key>__proto__</key><dict><key>polluted</key><true/></dict></dict></plist>')!;
    expect(Object.keys(v)).toEqual(['__proto__']);
    expect((v as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
