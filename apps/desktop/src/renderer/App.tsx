import { StudioView } from './views/StudioView';

// All other views are accessible via the kebab menu inside StudioView.
// The sidebar has been removed; Studio is now the fullscreen root.
export default function App(): JSX.Element {
  return <StudioView />;
}
