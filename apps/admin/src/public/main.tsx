import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { ResetPassword } from './ResetPassword';
import { Download } from './Download';

/*
 * The public pages the API serves to any PC on the office network (apps/new_api/src/utils/adminPanel.ts):
 * /reset-password (the link in a reset email) and /download (the installers). No session here.
 */
const page = window.location.pathname.replace(/\/+$/, '');

createRoot(document.getElementById('root')!).render(
  <StrictMode>{page.endsWith('/download') ? <Download /> : <ResetPassword />}</StrictMode>,
);
