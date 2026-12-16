import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmHost, ToastHost } from '@mobpilot/ui';
import './index.css';
import { SessionProvider } from './lib/session';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <App />
    </SessionProvider>
    <ToastHost />
    <ConfirmHost />
  </StrictMode>,
);
