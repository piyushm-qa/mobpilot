import { useEffect } from 'react';
import { useDevicesStore } from '../store/devices';

export function DevicesView(): JSX.Element {
  const {
    devices, emulators, loading, screenshot,
    refresh, takeScreenshot, bootEmulator,
  } = useDevicesStore();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="flex h-full gap-4 p-6">
      <div className="flex-1">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-semibold">Devices</h2>
          <button
            onClick={() => void refresh()}
            className="rounded bg-slate-700 px-3 py-1 text-sm hover:bg-slate-600"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {devices.length === 0 && !loading && (
          <p className="text-sm text-slate-400">No devices connected.</p>
        )}

        <ul className="space-y-2">
          {devices.map((d) => (
            <li
              key={d.id}
              className="flex items-center justify-between rounded border border-slate-700 bg-slate-800 px-3 py-2"
            >
              <div>
                <div className="font-medium">{d.name}</div>
                <div className="text-xs text-slate-400">
                  {d.id} · {d.state} {d.isEmulator ? '· emulator' : ''}
                </div>
              </div>
              <button
                onClick={() => void takeScreenshot(d.id)}
                disabled={d.state !== 'device'}
                className="rounded bg-indigo-600 px-3 py-1 text-sm hover:bg-indigo-500 disabled:opacity-40"
              >
                Screenshot
              </button>
            </li>
          ))}
        </ul>

        <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-300">
          Emulators
        </h3>
        {emulators.length === 0 && !loading && (
          <p className="text-sm text-slate-400">No emulators configured.</p>
        )}
        <ul className="space-y-2">
          {emulators.map((e) => (
            <li
              key={e.name}
              className="flex items-center justify-between rounded border border-slate-700 bg-slate-800 px-3 py-2"
            >
              <span className="text-sm">{e.name}</span>
              <button
                onClick={() => void bootEmulator(e.name)}
                className="rounded bg-emerald-700 px-3 py-1 text-sm hover:bg-emerald-600"
              >
                Launch
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="w-80 shrink-0 rounded border border-slate-700 bg-slate-950 p-3">
        <h3 className="mb-2 text-sm font-semibold text-slate-300">Preview</h3>
        {screenshot ? (
          <img src={screenshot} alt="device screen" className="w-full rounded" />
        ) : (
          <p className="text-xs text-slate-500">
            Take a screenshot to preview a device.
          </p>
        )}
      </div>
    </div>
  );
}
