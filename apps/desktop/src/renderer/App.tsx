import { useState } from 'react';
import { Placeholder } from './views/Placeholder';
import { DevicesView } from './views/DevicesView';
import { SettingsView } from './views/SettingsView';
import { SuitesView } from './views/SuitesView';
import { TestEditorView } from './views/TestEditorView';
import { ResultsView } from './views/ResultsView';
import { LogsView } from './views/LogsView';
import { MetricsView } from './views/MetricsView';
import { DesignView } from './views/DesignView';
import { AgentView } from './views/AgentView';
import { StudioView } from './views/StudioView';

const VIEWS = [
  'Studio', 'Devices', 'Agent', 'Editor', 'Suites',
  'Results', 'Design', 'Metrics', 'Logs', 'Settings',
] as const;

type ViewName = (typeof VIEWS)[number];

export default function App(): JSX.Element {
  const [active, setActive] = useState<ViewName>('Studio');

  return (
    <div className="flex h-screen bg-slate-900 text-slate-100">
      <nav className="w-48 shrink-0 border-r border-slate-700 bg-slate-950 p-2">
        <div className="px-2 py-3 text-lg font-bold">MobPilot</div>
        {VIEWS.map((view) => (
          <button
            key={view}
            onClick={() => setActive(view)}
            className={`block w-full rounded px-3 py-2 text-left text-sm ${
              active === view ? 'bg-slate-700' : 'hover:bg-slate-800'
            }`}
          >
            {view}
          </button>
        ))}
      </nav>
      <main className="flex-1 overflow-auto">
        {active === 'Studio' ? <StudioView /> :
         active === 'Devices' ? <DevicesView /> :
         active === 'Settings' ? <SettingsView /> :
         active === 'Suites' ? <SuitesView onViewResults={() => setActive('Results')} /> :
         active === 'Editor' ? <TestEditorView /> :
         active === 'Results' ? <ResultsView /> :
         active === 'Logs' ? <LogsView /> :
         active === 'Metrics' ? <MetricsView /> :
         active === 'Design' ? <DesignView /> :
         active === 'Agent' ? <AgentView /> :
         <Placeholder name={active} />}
      </main>
    </div>
  );
}
