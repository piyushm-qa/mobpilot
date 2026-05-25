import { useEffect, useRef, useState, useCallback } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { api } from '../api';
import { useDevicesStore } from '../store/devices';
import { Page, Card, Button } from '../ui';

interface MetricSample {
  timestamp: number;
  cpuPercent: number;
  memoryMb?: number;
  batteryPercent: number;
  batteryTemperature?: number;
}

const MAX_SAMPLES = 60;

function StatTile({ label, value, unit }: { label: string; value: number | undefined; unit: string }): JSX.Element {
  return (
    <div className="rounded border border-slate-700 bg-slate-900 px-4 py-3 text-center">
      <div className="text-xs text-slate-400">{label}</div>
      <div className="mt-1 text-xl font-bold text-slate-100">
        {value !== undefined ? `${value.toFixed(1)}${unit}` : '—'}
      </div>
    </div>
  );
}

export function MetricsView(): JSX.Element {
  const { devices } = useDevicesStore();
  const connectedDevices = devices.filter((d) => d.state === 'device');

  const [deviceId, setDeviceId] = useState('');
  const [packageName, setPackageName] = useState('');
  const [samples, setSamples] = useState<MetricSample[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');

  const esRef = useRef<EventSource | null>(null);

  const activeDeviceId = deviceId || connectedDevices[0]?.id || '';
  const latest = samples[samples.length - 1];

  const stopStream = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    setStreaming(false);
  }, []);

  const startStream = useCallback(() => {
    if (!activeDeviceId) {
      setError('Select a device first.');
      return;
    }
    stopStream();
    setSamples([]);
    setError('');

    const url = api.metricsUrl(activeDeviceId, packageName.trim() || undefined);
    const es = new EventSource(url);
    esRef.current = es;
    setStreaming(true);

    es.onmessage = (ev) => {
      try {
        const sample = JSON.parse(ev.data as string) as MetricSample;
        setSamples((prev) => {
          const next = [...prev, sample];
          return next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
        });
      } catch {
        // skip
      }
    };

    es.onerror = () => {
      setError('Metrics stream disconnected.');
      stopStream();
    };
  }, [activeDeviceId, packageName, stopStream]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { stopStream(); };
  }, [stopStream]);

  const chartData = samples.map((s, i) => ({
    i,
    cpu: s.cpuPercent,
    mem: s.memoryMb,
    bat: s.batteryPercent,
  }));

  return (
    <Page
      title="Metrics"
      actions={
        streaming ? (
          <Button onClick={stopStream} variant="danger" size="md">Stop</Button>
        ) : (
          <Button onClick={startStream} variant="primary" size="md" disabled={!activeDeviceId}>
            Start
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4 h-full">
        {/* Config */}
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Device</label>
              {connectedDevices.length === 0 ? (
                <span className="text-sm text-slate-500">No device connected</span>
              ) : (
                <select
                  value={activeDeviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-200"
                >
                  {connectedDevices.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Package (optional)</label>
              <input
                type="text"
                placeholder="com.example.app"
                value={packageName}
                onChange={(e) => setPackageName(e.target.value)}
                className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 w-56"
              />
            </div>
          </div>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        </Card>

        {/* Stat tiles */}
        <div className="grid grid-cols-4 gap-3">
          <StatTile label="Battery" value={latest?.batteryPercent} unit="%" />
          <StatTile label="CPU" value={latest?.cpuPercent} unit="%" />
          <StatTile label="Memory" value={latest?.memoryMb} unit=" MB" />
          <StatTile label="Batt Temp" value={latest?.batteryTemperature} unit="°C" />
        </div>

        {/* Charts */}
        <div className="flex flex-col gap-4 flex-1 min-h-0">
          <Card title="CPU %">
            <ResponsiveContainer width="100%" height={120}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                <XAxis dataKey="i" hide />
                <YAxis domain={[0, 100]} width={32} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <Tooltip
                  contentStyle={{ background: '#1e293b', border: '1px solid #334155', fontSize: 11 }}
                  formatter={(v: number) => [`${v.toFixed(1)}%`, 'CPU']}
                />
                <Line type="monotone" dataKey="cpu" stroke="#818cf8" dot={false} strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Card>

          {packageName.trim() && (
            <Card title="Memory MB">
              <ResponsiveContainer width="100%" height={120}>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="i" hide />
                  <YAxis width={40} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{ background: '#1e293b', border: '1px solid #334155', fontSize: 11 }}
                    formatter={(v: number) => [`${v.toFixed(1)} MB`, 'Memory']}
                  />
                  <Line type="monotone" dataKey="mem" stroke="#34d399" dot={false} strokeWidth={2} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </Card>
          )}

          <Card title="Battery %">
            <ResponsiveContainer width="100%" height={120}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                <XAxis dataKey="i" hide />
                <YAxis domain={[0, 100]} width={32} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <Tooltip
                  contentStyle={{ background: '#1e293b', border: '1px solid #334155', fontSize: 11 }}
                  formatter={(v: number) => [`${v.toFixed(1)}%`, 'Battery']}
                />
                <Line type="monotone" dataKey="bat" stroke="#fbbf24" dot={false} strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Card>
        </div>

        <div className="text-xs text-slate-600">
          {samples.length} sample{samples.length !== 1 ? 's' : ''} (rolling window: {MAX_SAMPLES})
          {streaming ? ' — streaming' : ''}
        </div>
      </div>
    </Page>
  );
}
