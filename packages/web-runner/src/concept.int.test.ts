// Integration test — needs Playwright Chromium installed. Run with MOBPILOT_IT=1.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LiveBrowser } from './live';

const enabled = process.env['MOBPILOT_IT'] === '1';
// 1×1 transparent PNG.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const PAGE = `<!doctype html><title>Agri</title><style>body{font-family:Arial;margin:0}#hero{background:#0a3d2e;color:#fff;padding:40px}
.btn{background:#f5a623;color:#111;border-radius:6px;padding:10px 16px;display:inline-block}</style>
<header>Logo</header><section id="hero"><h1>Agriculture software</h1><p>Smart farming tools.</p><a class="btn" href="#">Read Impact Report</a><img src="/logo.png" alt="Farm logo"></section><footer>Footer</footer>`;

const pngWidth = (png: Buffer): number => png.readUInt32BE(16);

describe.skipIf(!enabled)('Product insights: component pictures and drawn concepts (browser)', () => {
  let site: Server, other: Server;
  let base = '', otherBase = '';
  const siteHits: string[] = [], otherHits: string[] = [];
  const b = new LiveBrowser();
  beforeAll(async () => {
    site = createServer((q, r) => {
      siteHits.push(`${q.method} ${q.url}`);
      if (q.url?.endsWith('.png')) { r.setHeader('content-type', 'image/png'); r.end(PIXEL); return; }
      r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(PAGE);
    });
    other = createServer((q, r) => { otherHits.push(`${q.method} ${q.url}`); r.setHeader('content-type', 'image/png'); r.end(PIXEL); });
    await Promise.all([site, other].map((s) => new Promise<void>((done) => s.listen(0, '127.0.0.1', () => done()))));
    base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
    otherBase = `http://127.0.0.1:${(other.address() as { port: number }).port}`;
    await b.ensure(`${base}/`);
  }, 60_000);
  afterAll(async () => { await b.close(); site.close(); other.close(); });

  it('pictures one component and reads its text, links, images and style', async () => {
    const { png, facts } = await b.captureComponent({ css: '#hero' });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(pngWidth(png)).toBe(facts.box.width);
    expect(facts.headings).toEqual(['h1: Agriculture software']);
    expect(facts.actions).toEqual([{ text: 'Read Impact Report', href: '#' }]);
    expect(facts.images[0]).toMatchObject({ alt: 'Farm logo', src: `${base}/logo.png` });
    expect(facts.style.background).toBe('rgb(10, 61, 46)');
    expect(facts.style.buttonBackground).toBe('rgb(245, 166, 35)');
    // At phone width, and the page goes back to the desktop width after.
    const phone = await b.captureComponent({ css: '#hero' }, { width: 390 });
    expect(phone.facts.viewport.width).toBe(390);
    expect((await b.ensure()).viewportSize()?.width).toBe(1280);
    await expect(b.captureComponent({ css: '#missing' })).rejects.toThrow(/no element matches/);
  }, 60_000);

  it('draws a concept with the site\'s own images only: no scripts, no other requests', async () => {
    siteHits.length = 0; otherHits.length = 0;
    const png = await b.renderConcept({
      width: 600, allowOrigins: [base],
      css: '.hero{background:#0a3d2e;color:#fff;padding:24px}',
      html: `<section class="hero"><h1>Agriculture software</h1><img src="${base}/logo.png" alt="">
        <img src="${otherBase}/tracker.png"><link rel="stylesheet" href="${otherBase}/x.css">
        <script>fetch('${otherBase}/script'); new Image().src='${otherBase}/js.png'</script>
        <img src="x" onerror="fetch('${otherBase}/onerror')"><iframe src="${otherBase}/frame"></iframe>
        <form action="${otherBase}/post" method="post"><button>Send</button></form></section>`,
    });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(pngWidth(png)).toBe(600);
    expect(siteHits).toEqual(['GET /logo.png']);
    expect(otherHits).toEqual([]);
    // A fixed height cuts the picture there.
    const cut = await b.renderConcept({ width: 390, height: 300, allowOrigins: [], html: '<div style="height:2000px;background:#eee">Tall</div>' });
    expect([pngWidth(cut), cut.readUInt32BE(20)]).toEqual([390, 300]);
  }, 60_000);
});
