import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, nativeImage } from 'electron';
import type { BugRegion } from '@mobpilot/shared';

export type ImageAnnotator = (png: Buffer, regions: BugRegion[]) => Promise<Buffer>;

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Pure layout (no Electron): the HTML that draws boxes and labels over a screenshot of `width`×`height`. */
export function annotationHtml(pngBase64: string, width: number, height: number, regions: BugRegion[]): string {
  const t = Math.max(3, Math.round(Math.min(width, height) / 240)); // border thickness
  const pad = t * 2; // space between the element and the box
  const font = Math.round(Math.min(36, Math.max(16, width / 40)));
  const labelH = Math.round(font * 1.3 + font * 0.5);
  const gap = Math.round(t * 1.5);
  // Top-to-bottom; the first label sits above its box, the last below its box, so labels don't collide.
  const order = regions.map((r, i) => ({ r, i })).sort((a, b) => a.r.y - b.r.y);
  const parts = order.map(({ r }, k) => {
    const x0 = Math.max(0, Math.round(r.x - pad));
    const y0 = Math.max(0, Math.round(r.y - pad));
    const x1 = Math.min(width, Math.round(r.x + r.width + pad));
    const y1 = Math.min(height, Math.round(r.y + r.height + pad));
    const shape = r.shape === 'circle' ? 'border-radius:50%;' : `border-radius:${t * 2}px;`;
    let html = `<div class="box" style="left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px;${shape}"></div>`;
    if (r.label?.trim()) {
      const preferBelow = order.length > 1 && k === order.length - 1;
      const above = y0 - gap - labelH;
      const below = y1 + gap;
      const top = (preferBelow ? (below + labelH <= height ? below : above) : (above >= 0 ? above : below));
      const safeTop = Math.max(0, Math.min(height - labelH, top));
      html += `<div class="label" style="left:${x0}px;top:${safeTop}px;max-width:${Math.max(120, width - x0 - 4)}px">${escapeHtml(r.label.trim().slice(0, 80))}</div>`;
    }
    return html;
  });
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
  html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #fff; }
  .shot { position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; }
  .box { position: absolute; box-sizing: border-box; border: ${t}px solid #e11d2e; background: rgba(225, 29, 46, 0.10);
         box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.95); }
  .label { position: absolute; box-sizing: border-box; height: ${labelH}px; padding: 0 ${Math.round(font * 0.45)}px;
           background: #e11d2e; color: #fff; font: 700 ${font}px/${labelH}px "Segoe UI", Arial, sans-serif;
           border-radius: ${Math.round(font * 0.25)}px; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.95);
           white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style></head><body><img class="shot" src="data:image/png;base64,${pngBase64}" alt="">${parts.join('')}</body></html>`;
}

/**
 * Draws red boxes with text labels on a screenshot, like a tester would by hand.
 * Renders off-screen in Chromium with JavaScript off; the output has the input's size.
 */
/** How the hidden render window is set up; hidden windows may not paint inside the app, so this is tried in order. */
export type RenderMode = 'offscreen' | 'parked' | 'hidden';

export function electronAnnotator(tempDir: string, trace: (step: string) => void = () => {}, mode: RenderMode = 'offscreen'): ImageAnnotator {
  return async (png, regions) => {
    const t0 = Date.now();
    const step = (s: string): void => trace(`${s} (+${Date.now() - t0} ms)`);
    const img = nativeImage.createFromBuffer(png);
    const { width, height } = img.getSize();
    if (!width || !height) throw new Error('not a readable image');
    const file = join(tempDir, `mobpilot-annotate-${randomUUID()}.html`);
    await writeFile(file, annotationHtml(png.toString('base64'), width, height, regions), 'utf8');
    step('html written');
    const win = new BrowserWindow({
      // "parked": a real window far off-screen (always painted); otherwise never shown.
      show: mode === 'parked', x: -32000, y: -32000, skipTaskbar: true, focusable: false, frame: false,
      width: Math.min(width, 1600), height: Math.min(height, 1000),
      webPreferences: {
        javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, zoomFactor: 1,
        backgroundThrottling: false, offscreen: mode === 'offscreen',
      },
    });
    step(`window created (${mode})`);
    const cdp = win.webContents.debugger;
    try {
      await win.loadFile(file);
      step('page loaded');
      // A window can't be taller than the screen, so capture through the DevTools protocol:
      // it sizes the page to the screenshot exactly and captures beyond the visible window.
      cdp.attach('1.3');
      step('debugger attached');
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      step('viewport set');
      const { data } = await cdp.sendCommand('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
      }) as { data: string };
      step('captured');
      return Buffer.from(data, 'base64');
    } finally {
      if (cdp.isAttached()) cdp.detach();
      win.destroy();
      await rm(file, { force: true });
    }
  };
}
