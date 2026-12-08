import { request as httpRequest } from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import { parseXmlPlist } from './profile';

/**
 * Apple's USB service (usbmuxd; on Windows the Apple Mobile Device Service on 127.0.0.1:27015) relays a
 * connection to a TCP port on a USB-connected iPhone.
 *
 * MobPilot reaches WebDriverAgent this way, with a fresh connection for every request, instead of running
 * `ios forward`. WebDriverAgent has no password, so its port is never opened on this computer, where
 * other programs (or other machines on the network) could reach it.
 */

const HEADER = 16;
const PROTOCOL_VERSION = 1;
const PLIST_MESSAGE = 8;
/** A device list is a few KB; anything bigger is not Apple's service. */
const MAX_REPLY = 1024 * 1024;
/** Screenshots and screen sources are a few MB; the cap only stops a runaway answer. */
const MAX_BODY = 64 * 1024 * 1024;
const WINDOWS_PORT = 27015;
const UNIX_SOCKET = '/var/run/usbmuxd';

const CLIENT = { BundleID: 'com.mobpilot.desktop', ClientVersionString: 'mobpilot-1', ProgName: 'MobPilot', kLibUSBMuxVersion: 3 };

export class UsbmuxError extends Error {
  override readonly name = 'UsbmuxError';
  constructor(message: string, readonly result?: number) {
    super(message);
  }
}

export interface UsbmuxDevice {
  /** usbmuxd's handle for the connection; changes when the phone is plugged in again. */
  deviceId: number;
  udid: string;
  /** "USB" or "Network" (Wi-Fi sync). */
  connectionType: string;
}

/** Opens a raw connection to Apple's USB service. */
export type UsbmuxSocketFactory = () => Socket;

export const defaultUsbmuxSocket: UsbmuxSocketFactory = () =>
  process.platform === 'win32' ? netConnect(WINDOWS_PORT, '127.0.0.1') : netConnect(UNIX_SOCKET);

/** Newer UDIDs carry a dash that Apple's service on Windows leaves out; compare without it. */
const udidKey = (udid: string): string => udid.replace(/-/g, '').toLowerCase();

/** usbmuxd wants the device port in network byte order. */
export const networkPort = (port: number): number => ((port & 0xff) << 8) | ((port >> 8) & 0xff);

const xmlEsc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One usbmuxd request: a 16-byte header and an XML property list. */
export function usbmuxMessage(fields: Record<string, string | number>): Buffer {
  const body = Object.entries(fields)
    .map(([k, v]) => `<key>${xmlEsc(k)}</key>${typeof v === 'number' ? `<integer>${Math.trunc(v)}</integer>` : `<string>${xmlEsc(v)}</string>`}`)
    .join('');
  const xml = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${body}</dict></plist>\n`, 'utf8');
  const head = Buffer.alloc(HEADER);
  head.writeUInt32LE(HEADER + xml.length, 0);
  head.writeUInt32LE(PROTOCOL_VERSION, 4);
  head.writeUInt32LE(PLIST_MESSAGE, 8);
  head.writeUInt32LE(1, 12);
  return Buffer.concat([head, xml]);
}

/** Opens the service and waits for the connection. */
function open(factory: UsbmuxSocketFactory, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = factory();
    const timer = setTimeout(() => fail(new UsbmuxError('Apple’s USB service did not answer. Restart the Apple Devices app (or iTunes) and try again.')), timeoutMs);
    const fail = (e: Error): void => {
      clearTimeout(timer);
      socket.destroy();
      const code = (e as NodeJS.ErrnoException).code;
      reject(code === 'ECONNREFUSED' || code === 'ENOENT'
        ? new UsbmuxError('Apple’s USB service is not running. Install the Apple Devices app (or iTunes) and connect the iPhone again.')
        : e);
    };
    socket.once('error', fail);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.off('error', fail);
      resolve(socket);
    });
  });
}

/**
 * Reads exactly one reply. The socket stays paused and keeps any bytes after the reply, so after a
 * successful Connect it can be handed to an HTTP client as the connection to the phone.
 */
function readReply(socket: Socket, timeoutMs: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let length = -1;
    let finished = false;
    const finish = (err: Error | null, reply?: Record<string, unknown>): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.off('readable', onReadable);
      socket.off('error', onError);
      socket.off('close', onClose);
      if (err) reject(err);
      else resolve(reply ?? {});
    };
    const onReadable = (): void => {
      if (length < 0) {
        const head = socket.read(HEADER) as Buffer | null;
        if (!head) return;
        length = head.readUInt32LE(0) - HEADER;
        if (length < 0 || length > MAX_REPLY || head.readUInt32LE(8) !== PLIST_MESSAGE) {
          finish(new UsbmuxError('Apple’s USB service sent a reply MobPilot does not understand.'));
          return;
        }
      }
      const body = length === 0 ? Buffer.alloc(0) : (socket.read(length) as Buffer | null);
      if (!body) return;
      try {
        finish(null, (parseXmlPlist(body.toString('utf8')) ?? {}) as Record<string, unknown>);
      } catch {
        finish(new UsbmuxError('Apple’s USB service sent a reply MobPilot does not understand.'));
      }
    };
    const onError = (e: Error): void => finish(e);
    const onClose = (): void => finish(new UsbmuxError('Apple’s USB service closed the connection.'));
    const timer = setTimeout(() => finish(new UsbmuxError('Apple’s USB service did not answer in time.')), timeoutMs);
    socket.on('readable', onReadable);
    socket.once('error', onError);
    socket.once('close', onClose);
    onReadable();
  });
}

function resultError(n: number, port: number): UsbmuxError {
  if (n === 3) return new UsbmuxError(`Nothing answered on port ${port} of the iPhone.`, n);
  if (n === 2) return new UsbmuxError('The iPhone was disconnected. Connect it again with the USB cable.', n);
  return new UsbmuxError(`Apple’s USB service refused the connection (code ${n}).`, n);
}

export class Usbmux {
  private readonly ids = new Map<string, number>();

  constructor(private readonly socket: UsbmuxSocketFactory = defaultUsbmuxSocket, private readonly timeoutMs = 5000) {}

  async listDevices(): Promise<UsbmuxDevice[]> {
    const s = await open(this.socket, this.timeoutMs);
    try {
      s.write(usbmuxMessage({ MessageType: 'ListDevices', ...CLIENT }));
      const reply = await readReply(s, this.timeoutMs);
      const list = Array.isArray(reply.DeviceList) ? (reply.DeviceList as unknown[]) : [];
      const devices: UsbmuxDevice[] = [];
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const props = (e.Properties && typeof e.Properties === 'object' ? e.Properties : {}) as Record<string, unknown>;
        const deviceId = Number(e.DeviceID ?? props.DeviceID);
        const udid = typeof props.SerialNumber === 'string' ? props.SerialNumber : '';
        if (Number.isInteger(deviceId) && deviceId >= 0 && udid) devices.push({ deviceId, udid, connectionType: String(props.ConnectionType ?? '') });
      }
      return devices;
    } finally {
      s.destroy();
    }
  }

  /** The phone's USB handle. Wi-Fi sync connections are never used: WebDriverAgent traffic stays on the cable. */
  private async deviceId(udid: string, refresh: boolean): Promise<number> {
    const key = udidKey(udid);
    if (!refresh && this.ids.has(key)) return this.ids.get(key)!;
    const usb = (await this.listDevices()).find((d) => udidKey(d.udid) === key && d.connectionType.toLowerCase() !== 'network');
    if (!usb) {
      this.ids.delete(key);
      throw new UsbmuxError('The iPhone is not connected with a USB cable. Connect it with the cable and unlock it.');
    }
    this.ids.set(key, usb.deviceId);
    return usb.deviceId;
  }

  /** A connection to `port` on the iPhone, ready for whatever protocol runs there. */
  async connect(udid: string, port: number): Promise<Socket> {
    for (const refresh of [false, true]) {
      const deviceId = await this.deviceId(udid, refresh);
      const s = await open(this.socket, this.timeoutMs);
      let result: number;
      try {
        s.write(usbmuxMessage({ MessageType: 'Connect', ...CLIENT, DeviceID: deviceId, PortNumber: networkPort(port) }));
        const reply = await readReply(s, this.timeoutMs);
        result = reply.MessageType === 'Result' ? Number(reply.Number) : -1;
      } catch (e) {
        s.destroy();
        throw e;
      }
      if (result === 0) {
        // Until a client takes the socket over, an error with no listener would crash the process.
        s.on('error', () => undefined);
        return s;
      }
      s.destroy();
      // A stale handle (the phone was plugged in again): look it up once more.
      if (result === 2 && !refresh) continue;
      throw resultError(result, port);
    }
    throw resultError(2, port);
  }
}

/** Waits for a promise unless the signal fires first; a socket that arrives too late is closed. */
function untilAborted(p: Promise<Socket>, signal: AbortSignal | null | undefined): Promise<Socket> {
  if (!signal) return p;
  if (signal.aborted) {
    void p.then((s) => s.destroy(), () => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason);
      void p.then((s) => s.destroy(), () => undefined);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (s) => { signal.removeEventListener('abort', onAbort); if (signal.aborted) s.destroy(); else resolve(s); },
      (e: unknown) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

function requestBody(body: RequestInit['body']): Buffer | undefined {
  if (body == null) return undefined;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new TypeError('Only string and binary request bodies can be sent to the iPhone.');
}

/**
 * A `fetch` for one port on one iPhone, for the WebDriverAgent client. Every request travels over its own
 * connection through Apple's USB service and closes after the answer. Nothing listens on this computer.
 */
export function usbmuxFetch(mux: Usbmux, udid: string, port: number): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const signal = init.signal ?? undefined;
    const body = requestBody(init.body);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
    headers.host = `127.0.0.1:${port}`;
    headers.connection = 'close';
    if (body) headers['content-length'] = String(body.length);

    const socket = await untilAborted(mux.connect(udid, port), signal);
    return new Promise<Response>((resolve, reject) => {
      const req = httpRequest({ method: init.method ?? 'GET', path: `${url.pathname}${url.search}`, headers, signal, createConnection: () => socket }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_BODY) { req.destroy(new UsbmuxError('The iPhone sent more data than MobPilot accepts for one answer.')); return; }
          chunks.push(c);
        });
        res.once('error', reject);
        res.once('end', () => {
          try {
            const status = res.statusCode ?? 0;
            if (status < 200 || status > 599) throw new UsbmuxError(`The iPhone answered with HTTP status ${status}.`);
            const out = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (v === undefined) continue;
              for (const one of Array.isArray(v) ? v : [v]) out.append(k, one);
            }
            const empty = status === 204 || status === 205 || status === 304;
            resolve(new Response(empty ? null : new Uint8Array(Buffer.concat(chunks)), { status, headers: out }));
          } catch (e) {
            reject(e);
          }
        });
      });
      req.once('error', (e) => { socket.destroy(); reject(e); });
      req.end(body);
    });
  }) as typeof fetch;
}
