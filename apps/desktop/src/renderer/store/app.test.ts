// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh app store, as on a new start, reading what the last run left in local storage. */
async function start() {
  vi.resetModules();
  return (await import('./app')).useApp;
}

beforeEach(() => localStorage.clear());

describe('reopening the session you were last in', () => {
  it('opens the last session of the project MobPilot starts in', async () => {
    localStorage.setItem('mobpilot.projectId', 'shop');
    localStorage.setItem('mobpilot.session.shop', 'ses_shop');
    const app = await start();
    expect(app.getState()).toMatchObject({ view: 'studio', projectId: 'shop', sessionId: 'ses_shop', restoredSessionId: 'ses_shop' });
  });

  it('starts on the new-session form when nothing was open', async () => {
    localStorage.setItem('mobpilot.projectId', 'shop');
    const app = await start();
    expect(app.getState()).toMatchObject({ projectId: 'shop', sessionId: null, restoredSessionId: null });
  });

  it("keeps each project's own last session, and a link to a session wins", async () => {
    const app = await start();
    app.getState().go('studio', { projectId: 'shop' });
    app.getState().setSession('ses_shop');
    app.getState().go('studio', { projectId: 'admin' });
    expect(app.getState().sessionId).toBeNull();
    app.getState().setSession('ses_admin');

    app.getState().go('studio', { projectId: 'shop' });
    expect(app.getState()).toMatchObject({ projectId: 'shop', sessionId: 'ses_shop', restoredSessionId: 'ses_shop' });
    app.getState().setProject('admin');
    expect(app.getState()).toMatchObject({ projectId: 'admin', sessionId: 'ses_admin' });

    // "Open conversation" from Settings → Orchestrator names the session: it opens, and is the one remembered.
    app.getState().go('studio', { projectId: 'shop', sessionId: 'ses_other' });
    expect(app.getState()).toMatchObject({ sessionId: 'ses_other', restoredSessionId: null });
    expect(localStorage.getItem('mobpilot.session.shop')).toBe('ses_other');
  });

  it('forgets a session once it is cleared', async () => {
    const app = await start();
    app.getState().go('studio', { projectId: 'shop' });
    app.getState().setSession('ses_shop');
    app.getState().setSession(null);
    expect(localStorage.getItem('mobpilot.session.shop')).toBeNull();
    expect((await start()).getState().sessionId).toBeNull();
  });
});
