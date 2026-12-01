// Integration test — needs Playwright Chromium installed. Run with MOBPILOT_IT=1.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LiveBrowser } from './live';

const enabled = process.env['MOBPILOT_IT'] === '1';
const HTML = `<!doctype html><title>Cart</title><main><h1>Your cart</h1><p id="total">Total: ₹200</p><button id="pay">Checkout</button></main>`;

describe.skipIf(!enabled)('Product insights "after" preview (browser)', () => {
  let server: Server;
  let base = '';
  const b = new LiveBrowser();
  beforeAll(async () => {
    server = createServer((_q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(HTML); });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    await b.ensure(base);
  }, 60_000);
  afterAll(async () => { await b.close(); server.close(); });

  it('pictures the change, keeps scripts out, then puts the page back', async () => {
    const page = await b.ensure();
    // Anything in the edit that runs would call this.
    let ran = 0;
    await page.exposeFunction('mpRan', () => { ran++; });
    const { png, unmatched } = await b.previewChange({
      css: '#total { font-size: 28px }',
      edits: [
        { selector: '#total', position: 'before', html: '<p id="fee">Delivery (est.): ₹40</p><script>mpRan()</script><img src="x" onerror="mpRan()"><svg onload="mpRan()"></svg>' },
        { selector: '#pay', text: 'Checkout · ₹240' },
        { selector: '#missing', text: 'x' },
      ],
    });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(unmatched).toEqual(['#missing']);
    // The page was reloaded: the site is unchanged and nothing from the edit ran.
    expect(await page.locator('#fee').count()).toBe(0);
    expect(await page.locator('#pay').textContent()).toBe('Checkout');
    await page.waitForTimeout(300);
    expect(ran).toBe(0);
  }, 60_000);
});
