// Recover the finished Flow clip that the canary generated but my runner failed
// to download (tile filter w>300&&h>300 excluded the 141x250 thumbnail, and there
// was no network-response listener). Proven path: click the tile, read the detail
// view <video> src, download via authenticated page.request.get.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const CDP = 'http://127.0.0.1:9222';
const PROJECT = 'https://flow.google.com/project/1e279601-b54c-49ea-a7eb-8ca88c731555';
const OUT_DIR = 'C:/Users/Tamng/flow-mcp/probe-out';
const DEST = 'C:/Projects/Claude/AI Video Tool/outputs/ai_assets/job_1796850376482_2/character_be_an_flow_canary.mp4';
const MARKER = DEST + '.flow.json';
fs.mkdirSync(OUT_DIR, { recursive: true });

const netUrls = new Set();
async function main() {
  const browser = await chromium.connectOverCDP(CDP);
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] || await ctx.newPage();

  page.on('response', (r) => {
    try {
      const u = r.url();
      const ct = (r.headers()['content-type'] || '');
      if (ct.startsWith('video/') || u.includes('getMediaUrlRedirect') || u.match(/\.mp4/i)) {
        netUrls.add(u.slice(0, 500));
      }
    } catch {}
  });

  await page.goto(PROJECT, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(5000);

  const tile = page.locator('img[alt="Generated video thumbnail"]').first();
  if (!(await tile.isVisible().catch(() => false))) {
    console.error(JSON.stringify({ ok: false, error: 'no generated video thumbnail found' }));
    process.exit(2);
  }
  await tile.click({ force: true });
  await page.waitForTimeout(6000);

  const detail = await page.evaluate(() => {
    const v = document.querySelector('video');
    return v ? { src: v.src || v.currentSrc || '', poster: v.getAttribute('poster') || '', w: v.videoWidth, h: v.videoHeight, dur: v.duration } : null;
  });
  console.log('DETAIL:', JSON.stringify(detail));
  if (!detail || !detail.src) {
    console.error(JSON.stringify({ ok: false, error: 'no video src in detail view' }));
    process.exit(3);
  }

  let ok = false;
  const candidates = [detail.src, detail.poster, ...Array.from(netUrls)].filter(Boolean);
  for (const url of [...new Set(candidates)]) {
    try {
      const resp = await page.request.get(url, { timeout: 120000 });
      if (!resp || !resp.ok()) continue;
      const ct = resp.headers()['content-type'] || '';
      const buf = await resp.body();
      if (buf.length > 10000 && (ct.startsWith('video/') || buf.slice(0, 12).toString().includes('ftyp'))) {
        fs.writeFileSync(DEST, buf);
        try { fs.writeFileSync(MARKER, JSON.stringify({ provider: 'flow_executed', bytes: buf.length, recovered: true, at: new Date().toISOString() })); } catch {}
        console.log(JSON.stringify({ ok: true, provider: 'flow_executed', path: DEST, bytes: buf.length }));
        ok = true;
        break;
      }
    } catch {}
  }
  if (!ok) { console.error(JSON.stringify({ ok: false, error: 'download failed', candidates: candidates.slice(0, 8) })); process.exit(4); }
  process.exit(0);
}
main().catch(e => { console.error('ERR:', e.message); process.exit(1); });
