// Integration test: the layout review on real pages in real Chromium. Run with MOBPILOT_IT=1.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyseLayout } from '@mobpilot/shared';
import { LiveBrowser } from './live';

const css = `*{box-sizing:border-box} body{margin:0;font:16px Arial} .wrap{width:1080px;margin:0 auto} .row{height:40px;margin-bottom:16px;background:#eef}
 .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)} input{width:100px;height:40px;padding:0 8px}
 .cut{width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .slides{width:1080px;overflow:hidden;white-space:nowrap} .slide{display:inline-block;width:1080px;height:60px}`;
const rows = (n: number) => Array.from({ length: n }, (_, i) => `<div class="row">Order ${i + 1}</div>`).join('');
const PAGES: Record<string, string> = {
  '/good': `<div class="wrap"><h1>Orders</h1><span class="sr">Skip to the content of this page</span>
    <p>All of the <b>orders</b> you placed <a href="#">this month</a>, with their status and the date on which each of them will reach you, in one list that wraps over two lines.</p>
    <label>Search <input style="width:300px" placeholder="Search orders"></label><div class="slides"><div class="slide">First slide</div><div class="slide">Second slide</div></div>${rows(5)}</div>`,
  '/cropped': `<div class="wrap"><h1>Add produce</h1><input placeholder="Select unit of measure"><input placeholder="Qty"><div class="cut">A label that does not fit in here at all</div>${rows(4)}</div>`,
  '/space': `<div class="wrap"><h1>Orders</h1><div class="row">Filters</div><div style="height:420px"></div><section>${rows(4)}</section></div>`,
  '/gap': `<div class="wrap"><h1>Orders</h1>${rows(3)}<div class="row" style="margin-top:100px">Order 4</div><div class="row">Order 5</div></div>`,
  '/wide': `<div class="wrap" style="width:1600px;margin:0"><h1>Report</h1><div class="row" style="width:1600px">Wide table</div></div>`,
  '/fade': `<div class="wrap"><h1>Orders</h1><div class="row">Filters</div><section style="height:420px;opacity:0">Shown on scroll</section><section>${rows(4)}</section></div>`,
  '/split': `<div style="display:flex;height:100vh"><div style="width:50%;background:#264"><h1>Welcome</h1><p style="position:absolute;bottom:20px">Oversee the platform</p></div><div style="width:50%;padding:40px"><h2>Sign in</h2><input placeholder="Email"><br><button>Log in</button></div></div>`,
  '/side': `<div style="width:460px;padding:20px"><h1>Profile</h1>${rows(6)}</div>`,
};

describe.skipIf(process.env['MOBPILOT_IT'] !== '1')('layout review on real pages', () => {
  let server: Server;
  let origin = '';
  let b: LiveBrowser;
  beforeAll(async () => {
    server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<!doctype html><title>t</title><style>${css}</style>${PAGES[q.url ?? ''] ?? ''}`); });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    b = new LiveBrowser();
    await b.ensure(`${origin}/good`, 'web-app');
  }, 60_000);
  afterAll(async () => { await b?.close(); server?.close(); }, 60_000);

  const review = async (path: string) => { await b.goto(`${origin}${path}`); return analyseLayout(await b.layout()); };

  it('should find nothing on a well laid out page', async () => {
    expect(await review('/good')).toEqual([]);
  });
  it('should measure a cropped placeholder and a cut-off label', async () => {
    const f = await review('/cropped');
    expect(f.map((x) => x.rule)).toEqual(['cut', 'cut']);
    expect(f.map((x) => x.text).join('\n')).toMatch(/placeholder “Select unit of measure” needs 1\d\d px and has [78]\d px/);
    expect(f.map((x) => x.text).join('\n')).toContain('“A label that does not fit in here at all”');
  });
  it('should find a large empty area and the one uneven gap', async () => {
    expect((await review('/space')).map((x) => x.text)).toEqual([expect.stringMatching(/^4[2-5]\d px of empty space between “Filters” and “Order 1”/)]);
    expect((await review('/gap')).map((x) => x.text)).toEqual(['100 px between “Order 3” and “Order 4”; the others here are 16 px']);
  });
  it('should count content that fades in later as there, and find the empty side of a split screen', async () => {
    expect(await review('/fade')).toEqual([]);
    expect((await review('/split')).map((x) => x.text)).toEqual([expect.stringMatching(/^\d+ px of empty space below “Log in”/)]);
  });
  it('should find a page that scrolls sideways, and one with everything on the left', async () => {
    expect((await review('/wide')).map((x) => x.rule)).toContain('overflow');
    expect((await review('/side')).map((x) => x.text)).toEqual([expect.stringMatching(/^everything is on the left: 8\d\d px of the 12\d\d px window is empty/)]);
  });
});
