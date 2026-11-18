import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, nativeImage } from 'electron';
import type { PdfRenderer } from '@mobpilot/http-api';

const MAX_IMAGE_WIDTH = 720; // px; enough for a sharp half-page screenshot on A4

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Renders report HTML to PDF in a hidden window. JavaScript is off in that window:
 * the report is static, and its text can include content copied from the app under test.
 */
export function electronPdfRenderer(tempDir: string): PdfRenderer {
  return {
    async image(path) {
      const img = nativeImage.createFromPath(path);
      if (img.isEmpty()) return undefined;
      const scaled = img.getSize().width > MAX_IMAGE_WIDTH ? img.resize({ width: MAX_IMAGE_WIDTH, quality: 'best' }) : img;
      return `data:image/jpeg;base64,${scaled.toJPEG(85).toString('base64')}`;
    },

    async render(html, { footer }) {
      const file = join(tempDir, `mobpilot-report-${randomUUID()}.html`);
      await writeFile(file, html, 'utf8');
      const win = new BrowserWindow({
        show: false,
        webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      try {
        await win.loadFile(file);
        return await win.webContents.printToPDF({
          pageSize: 'A4',
          printBackground: true,
          preferCSSPageSize: true,
          displayHeaderFooter: true,
          headerTemplate: '<span></span>',
          footerTemplate: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:7pt;color:#8a8f9c;width:100%;padding:0 14mm;display:flex;justify-content:space-between">`
            + `<span>${escapeHtml(footer)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
        });
      } finally {
        win.destroy();
        await rm(file, { force: true });
      }
    },
  };
}
