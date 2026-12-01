import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { PathGrants, canNavigate, canOpenExternal, canOpenPath, canOpenTrace, canShowItem } from './policy';

const ws = join(tmpdir(), 'MobPilot', 'workspace');
const doc = join(ws, 'projects', 'prj_1', 'docs', 'files', 'doc_1-SOW.pdf');

describe('desktop IPC policy', () => {
  it('opens only uploaded document types inside the workspace', () => {
    expect(canOpenPath(doc, ws)).toBe(true);
    expect(canOpenPath(join(ws, 'projects', 'prj_1', 'docs', 'files', 'evil.exe'), ws)).toBe(false);
    expect(canOpenPath(join(ws, 'x.bat'), ws)).toBe(false);
    expect(canOpenPath(join(ws, '..', 'outside.pdf'), ws)).toBe(false);
    expect(canOpenPath(join(tmpdir(), 'Windows', 'notepad.pdf'), ws)).toBe(false);
    expect(canOpenPath('relative/SOW.pdf', ws)).toBe(false);
  });

  it('opens traces only as zips in the workspace', () => {
    expect(canOpenTrace(join(ws, 'projects', 'p', 'artifacts', 'files', 'art_1.zip'), ws)).toBe(true);
    expect(canOpenTrace(join(ws, 'projects', 'p', 'artifacts', 'files', 'art_1.js'), ws)).toBe(false);
    expect(canOpenTrace(join(tmpdir(), 'trace.zip'), ws)).toBe(false);
  });

  it('reveals workspace items and folders the user picked', () => {
    const grants = new PathGrants();
    const picked = join(tmpdir(), 'exports', 'shop');
    expect(canShowItem(picked, ws, grants)).toBe(false);
    grants.grant(picked);
    expect(canShowItem(picked, ws, grants)).toBe(true);
    expect(canShowItem(doc, ws, grants)).toBe(true);
  });

  it('opens https links, and http only for the local API', () => {
    expect(canOpenExternal('https://developer.android.com/x', 'http://127.0.0.1:8686')).toBe(true);
    expect(canOpenExternal('http://127.0.0.1:8686/api/v1/projects/p/runs/r/report?token=t', 'http://127.0.0.1:8686')).toBe(true);
    expect(canOpenExternal('http://127.0.0.1:86860/x', 'http://127.0.0.1:8686')).toBe(false);
    expect(canOpenExternal('http://evil.example/', 'http://127.0.0.1:8686')).toBe(false);
    for (const u of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:', 'smb://host/share', 'not a url']) {
      expect(canOpenExternal(u, 'http://127.0.0.1:8686'), u).toBe(false);
    }
  });

  it('keeps the window on the app', () => {
    expect(canNavigate('http://localhost:5173/#/studio', 'http://localhost:5173')).toBe(true);
    expect(canNavigate('https://evil.example/', 'http://localhost:5173')).toBe(false);
    expect(canNavigate('file:///app/renderer/index.html', undefined)).toBe(true);
    expect(canNavigate('https://evil.example/', undefined)).toBe(false);
  });
});

describe('allowPermission', () => {
  const app = 'http://localhost:5173';
  it('lets the app page use the microphone (voice input), and nothing more', async () => {
    const { allowPermission } = await import('./policy');
    expect(allowPermission('media', { mediaTypes: ['audio'], requestingUrl: `${app}/` }, app)).toBe(true);
    expect(allowPermission('media', { mediaTypes: ['audio', 'video'], requestingUrl: `${app}/` }, app)).toBe(false);
    expect(allowPermission('media', { mediaTypes: ['video'], requestingUrl: `${app}/` }, app)).toBe(false);
    expect(allowPermission('media', { mediaTypes: [], requestingUrl: `${app}/` }, app)).toBe(false);
    expect(allowPermission('media', { mediaTypes: ['audio'], requestingUrl: 'https://evil.example/' }, app)).toBe(false);
    expect(allowPermission('media', { mediaTypes: ['audio'], requestingUrl: 'file:///C:/app/index.html' }, undefined)).toBe(true);
    expect(allowPermission('geolocation', { requestingUrl: `${app}/` }, app)).toBe(false);
    expect(allowPermission('display-capture', { requestingUrl: `${app}/` }, app)).toBe(false);
    expect(allowPermission('fullscreen', {}, app)).toBe(true);
  });
});
