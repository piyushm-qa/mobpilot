/** GET /devices/:id/performance (PhonePerfReport in @mobpilot/shared). */
export interface PhonePerf {
  timestamp: string;
  deviceId: string;
  package: string;
  driver: string;
  frames?: { totalFrames: number; droppedFrames: number; droppedPercent: number; windowMs?: number; refreshRateHz?: number };
  memory?: { pssMb: number; rssMb?: number };
  cpuPercent?: number;
  battery?: { level: number; temperatureC: number };
  unavailable: Record<string, string>;
}

/** GET /web/:pid/performance (WebPerfReport in @mobpilot/shared). */
export interface WebPerf {
  timestamp: string;
  url: string;
  driver: string;
  vitals: { lcpMs?: number; fcpMs?: number; ttfbMs?: number; cls?: number; inpMs?: number };
  failedRequests: { method: string; url: string; status: number }[];
  requestCount: number;
  noResponseCount: number;
  unavailable: Record<string, string>;
}

const round = (n: number, d = 1): string => String(Math.round(n * 10 ** d) / 10 ** d);

function notMeasured(u: Record<string, string>): string[] {
  const e = Object.entries(u);
  return e.length ? ['Not measured (report these as not measured, never as 0 or good):', ...e.map(([k, why]) => `- ${k}: ${why}`)] : [];
}

export function phonePerfText(r: PhonePerf): string {
  const lines = [`Performance of ${r.package} on ${r.deviceId} (measured with ${r.driver} at ${r.timestamp}):`];
  const f = r.frames;
  if (f) {
    const window = f.windowMs ? ` over ${Math.round(f.windowMs)} ms` : '';
    const hz = f.refreshRateHz ? ` at ${Math.round(f.refreshRateHz)} Hz` : '';
    lines.push(`Frames: ${f.totalFrames} drawn, ${f.droppedFrames} dropped or late (${round(f.droppedPercent)}%)${window}${hz}`);
  }
  if (r.memory) lines.push(`Memory: ${round(r.memory.pssMb)} MB PSS${r.memory.rssMb !== undefined ? `, ${round(r.memory.rssMb)} MB RSS` : ''}`);
  if (r.cpuPercent !== undefined) lines.push(`CPU: ${round(r.cpuPercent)}% for the whole device (not this app alone)`);
  if (r.battery) lines.push(`Battery: ${r.battery.level}%, ${round(r.battery.temperatureC)} °C`);
  return [...lines, ...notMeasured(r.unavailable)].join('\n');
}

/** web.dev's published thresholds: good up to the first value, poor above the second. */
const VITALS: { key: keyof WebPerf['vitals']; name: string; unit: string; good: number; poor: number }[] = [
  { key: 'lcpMs', name: 'LCP', unit: 'ms', good: 2500, poor: 4000 },
  { key: 'fcpMs', name: 'FCP', unit: 'ms', good: 1800, poor: 3000 },
  { key: 'ttfbMs', name: 'TTFB', unit: 'ms', good: 800, poor: 1800 },
  { key: 'cls', name: 'CLS', unit: '', good: 0.1, poor: 0.25 },
  { key: 'inpMs', name: 'INP', unit: 'ms', good: 200, poor: 500 },
];

export function webPerfText(r: WebPerf): string {
  const vitals = VITALS.flatMap(({ key, name, unit, good, poor }) => {
    const v = r.vitals[key];
    if (v === undefined) return [];
    const rating = v <= good ? 'good' : v <= poor ? 'needs improvement' : 'poor';
    return [`${name} ${unit ? `${Math.round(v)} ${unit}` : round(v, 3)} (${rating})`];
  });
  const lines = [
    `Fresh load of ${r.url} (measured with ${r.driver} at ${r.timestamp}; a lab reading on this computer, not field data).`,
    'The page was reloaded to measure it: anything typed is gone. Take a new web_snapshot before using refs.',
    vitals.length ? `Web Vitals: ${vitals.join(' · ')}. Ratings use web.dev thresholds.` : 'Web Vitals: none reported.',
    `Requests during the load: ${r.requestCount} (${r.failedRequests.length} failed with HTTP 400 or above, ${r.noResponseCount} without a response)`,
    ...r.failedRequests.map((q) => `- ${q.method} ${q.url} → ${q.status}`),
  ];
  return [...lines, ...notMeasured(r.unavailable)].join('\n');
}
