import { useState } from 'react';
import { ProjectsView } from './views/ProjectsView';
import { StudioView } from './views/StudioView';

export default function App(): JSX.Element {
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  if (!activeProjectId) {
    return <ProjectsView onOpen={setActiveProjectId} />;
  }

  return (
    <StudioView
      projectId={activeProjectId}
      onBackToProjects={() => setActiveProjectId(null)}
    />
  );
}
