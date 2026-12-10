// Generate a genuine expressive animation of Bé An in Flow.
// User explicitly approved this generation in chat ("approve the generation").
// Flow credits are spent on submit; this is the user-approved Tier 1 route.
// Steps: ensure Bé An character attached as ingredient, Veo 3.1 - Lite,
// Video+Ingredients, 9:16, x1, type prompt, submit, approve credit dialog if
// shown, poll for the finished video, download it to the job asset folder.
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const CDP = 'http://127.0.0.1:9222';
const PROJECT = 'https://flow.google.com/project/1e279601-b54c-49ea-a7eb-8ca88c731555';
const OUT_DIR = 'C:/Users/Tamng/flow-mcp/probe-out';
const DEST_DIR = 'C:/Projects/Claude/AI Video Tool/outputs/ai_assets/job_1796850376482_2';
const DEST = path.join(DEST_DIR, 'character_be_an_flow.mp4');
const PROMPT = 'The girl from the attached character ingredient (yellow and orange outfit, white daisy hair clips in her black hair) comes to life and performs expressively for the camera: she smiles brightly, blinks naturally, speaks animatedly with lively lip movement and cheerful facial expressions, nods her head gently, tilts her head playfully to the side and waves her hand in greeting. Cute children story presenter style, vertical video.';
fs.mkdirSync(OUT_DIR, { recursive: true });

if (fs.existsSync(DEST) && fs.statSync(DEST).size > 10000) {
  console.log('ALREADY_EXISTS:', DEST, fs.statSync(DEST).size);
  process.exit(0);
}

async function shot(page, tag) {
  const p = `${OUT_DIR}/${tag}.png`;
  await page.screenshot({ path: p, fullPage: true }).catch(() => {});
  console.log('SHOT:', p);
}

async function clickVisible(page, selector, label, force = true) {
  const loc = page.locator(selector).first();
  if (await loc.isVisible().catch(() => false)) {
    await loc.click({ force });
    console.log('CLICKED:', label);
    return true;
  }
  console.log('NOT_FOUND:', label);
  return false;
}

function stateText() {
  const btns = Array.from(document.querySelectorAll('button')).filter(b => b.offsetParent)
    .map(b => (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 80));
  const box = document.querySelector('[contenteditable="true"]');
  const videos = Array.from(document.querySelectorAll('video')).map(v => ({
    src: (v.src || v.currentSrc || '').slice(0, 300),
    poster: (v.getAttribute('poster') || '').slice(0, 300),
    w: v.videoWidth, h: v.videoHeight, dur: v.duration,
  }));
  const imgs = Array.from(document.querySelectorAll('img')).filter(i => i.offsetParent)
    .map(i => (i.src || '').slice(0, 300));
  return { url: location.href, buttons: btns, promptText: box ? (box.textContent || '').trim().slice(0, 250) : null, videos, imgs };
}

async function snapshot(page, tag) {
  const s = await page.evaluate(stateText);
  await shot(page, tag);
  console.log('STATE ' + tag + ': prompt=' + JSON.stringify(s.promptText) + ' videos=' + JSON.stringify(s.videos));
  return s;
}

async function tryDownload(page, url) {
  try {
    const resp = await page.request.get(url, { timeout: 120000 });
    if (resp && resp.ok()) {
      const ct = resp.headers()['content-type'] || '';
      const buf = await resp.body();
      console.log('DL_TRY:', url.slice(0, 140), 'ct=', ct, 'bytes=', buf.length);
      if (buf.length > 10000 && (ct.startsWith('video/') || buf.slice(0, 12).toString().includes('ftyp'))) {
        fs.writeFileSync(DEST, buf);
        return true;
      }
    } else {
      console.log('DL_HTTP:', resp ? resp.status() : 'none', url.slice(0, 140));
    }
  } catch (e) {
    console.log('DL_ERR:', e.message.slice(0, 160));
  }
  return false;
}

async function main() {
  const browser = await chromium.connectOverCDP(CDP);
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] || await ctx.newPage();

  // Record media URLs seen on the network (helps find the finished video URL).
  const netUrls = new Set();
  page.on('response', (r) => {
    try {
      const u = r.url();
      const ct = (r.headers()['content-type'] || '');
      if (ct.startsWith('video/') || u.includes('getMediaUrlRedirect') || u.includes('media')) {
        netUrls.add(u.slice(0, 400));
      }
    } catch { /* ignore */ }
  });

  await page.goto(PROJECT, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(5000);

  const baselineState = await page.evaluate(stateText);
  const baselineVideos = new Set(baselineState.videos.map(v => v.src).filter(Boolean));
  const baselineImgs = new Set(baselineState.imgs);
  console.log('BASELINE_VIDEOS:', JSON.stringify([...baselineVideos]));
  console.log('BASELINE_IMG_COUNT:', baselineImgs.size);

  // --- Ensure Bé An ingredient attached ---
  let hasIng = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some(b => (b.getAttribute('aria-label') || '') === 'Ingredient'));
  console.log('INGREDIENT_ATTACHED:', hasIng);
  if (!hasIng) {
    await clickVisible(page, 'button[aria-label="Add ingredients to the prompt box"]', 'ingredients');
    await page.waitForTimeout(3000);
    await clickVisible(page, '[class*="character-tile"]:has-text("Untitled character")', 'char-tile');
    await page.waitForTimeout(1500);
    await clickVisible(page, 'button:has-text("Add to prompt")', 'add-to-prompt');
    await page.waitForTimeout(3000);
    hasIng = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button')).some(b => (b.getAttribute('aria-label') || '') === 'Ingredient'));
    console.log('INGREDIENT_ATTACHED_AFTER:', hasIng);
  }

  // --- Settings: Video, Ingredients, 9:16, Veo 3.1 - Lite, x1 ---
  await clickVisible(page, 'button[aria-label="Settings trigger"]', 'settings');
  await page.waitForTimeout(2500);
  await snapshot(page, '80-settings');

  const checkedOf = (needle) => page.evaluate((n) => {
    const items = Array.from(document.querySelectorAll('[role="radio"],[role="menuitemradio"]'));
    const it = items.find(i => (i.textContent || '').toLowerCase().includes(n.toLowerCase()));
    return it ? it.getAttribute('aria-checked') : null;
  }, needle);

  console.log('VIDEO_CHECKED:', await checkedOf('videocam'));
  if ((await checkedOf('videocam')) !== 'true') {
    await clickVisible(page, 'button:has-text("videocamVideo")', 'video-mode');
    await page.waitForTimeout(2000);
  }
  console.log('INGREDIENTS_CHECKED:', await checkedOf('ingredients'));
  if ((await checkedOf('ingredients')) !== 'true') {
    await clickVisible(page, 'button:has-text("Ingredients")', 'ingredients-mode');
    await page.waitForTimeout(2000);
  }

  await clickVisible(page, 'button:has-text("9:16")', 'ratio-9x16');
  await page.waitForTimeout(1200);

  const modelText = await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x =>
      (x.textContent || '').includes('Omni') || (x.textContent || '').includes('Veo'));
    return b ? (b.textContent || '').trim() : null;
  });
  console.log('MODEL_SHOWN:', modelText);
  if (!modelText || !modelText.includes('Veo 3.1')) {
    await clickVisible(page, 'button:has-text("Omni")', 'model-dropdown');
    await page.waitForTimeout(2500);
    await clickVisible(page, 'button:has-text("Veo 3.1 - Lite")', 'veo-lite');
    await page.waitForTimeout(2000);
  }

  await clickVisible(page, 'button:has-text("x1")', 'count-x1');
  await page.waitForTimeout(1200);
  await snapshot(page, '81-ready');

  // --- Type prompt ---
  const box = page.locator('[contenteditable="true"]:visible').first();
  await box.click({ force: true });
  await page.keyboard.press('Control+a').catch(() => {});
  await box.type(PROMPT, { delay: 10 });
  await page.waitForTimeout(1500);
  await snapshot(page, '82-prompt-typed');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);

  // --- Submit (spends credits; user explicitly approved) ---
  const submit = page.locator('button[aria-label="Start generation"]').first();
  if (!await submit.isVisible().catch(() => false)) {
    console.error('NO_SUBMIT_BUTTON');
    await shot(page, '83-no-submit');
    process.exit(2);
  }
  const disabled = await submit.getAttribute('disabled').catch(() => null);
  const ariaDisabled = await submit.getAttribute('aria-disabled').catch(() => null);
  console.log('SUBMIT_DISABLED:', disabled, ariaDisabled);
  await submit.click({ force: true });
  console.log('SUBMITTED_GENERATION');
  await page.waitForTimeout(6000);
  await snapshot(page, '84-after-submit');

  // --- Poll: approve credit dialog if shown + watch for the new video ---
  const deadline = Date.now() + 8 * 60 * 1000;
  let approved = false;
  let found = null;
  let tick = 0;
  while (Date.now() < deadline) {
    tick++;
    if (!approved) {
      for (const frame of page.frames()) {
        for (const word of ['Approve', 'Approva']) {
          const el = frame.getByText(word, { exact: true }).first();
          if (await el.isVisible().catch(() => false)) {
            await el.click({ force: true }).catch(() => {});
            approved = true;
            console.log('CREDIT_DIALOG_APPROVED via:', word);
            break;
          }
        }
        if (approved) break;
      }
    }

    const s = await page.evaluate(stateText).catch(() => null);
    if (s) {
      const news = s.videos.filter(v => v.src && !baselineVideos.has(v.src));
      if (news.length) {
        // Prefer a real http(s) src; keep blob/poster candidates too.
        found = news.find(v => /^https?:\/\//.test(v.src)) || news[0];
        break;
      }
    }

    if (tick % 6 === 0) {
      await snapshot(page, '85-wait-' + tick);
      console.log('WAITING... tick', tick, 'approved=', approved, 'netUrls=', netUrls.size);
    }
    await page.waitForTimeout(5000);
  }

  if (!found) {
    console.error('TIMEOUT_NO_NEW_VIDEO');
    console.log('NET_URLS:', JSON.stringify([...netUrls]));
    await snapshot(page, '86-timeout');
    process.exit(3);
  }
  console.log('NEW_VIDEO:', JSON.stringify(found));
  await snapshot(page, '87-found');
  await page.waitForTimeout(4000);

  // --- Download ---
  fs.mkdirSync(DEST_DIR, { recursive: true });
  let ok = false;

  const candidates = [];
  if (found.src && /^https?:\/\//.test(found.src)) candidates.push(found.src);
  if (found.poster && /^https?:\/\//.test(found.poster)) candidates.push(found.poster);
  for (const u of netUrls) {
    if (/getMediaUrlRedirect|video|\.mp4/.test(u)) candidates.push(u);
  }
  const uuids = new Set();
  for (const c of candidates) {
    const m = c.match(/name=([a-f0-9-]{36})/);
    if (m) uuids.add(m[1]);
  }
  for (const uuid of uuids) {
    candidates.push(`https://flow.google.com/api/trpc/media.getMediaUrlRedirect?name=${uuid}`);
    candidates.push(`https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=${uuid}`);
  }

  for (const c of [...new Set(candidates)]) {
    if (await tryDownload(page, c)) { ok = true; break; }
  }

  if (!ok) {
    console.log('DIRECT_DOWNLOAD_FAILED; candidates=', [...new Set(candidates)].slice(0, 10));
    await snapshot(page, '88-download-failed');
  }

  console.log(ok ? 'RESULT_OK ' + DEST : 'RESULT_DOWNLOAD_FAILED');
  process.exit(ok ? 0 : 4);
}

main().catch(e => { console.error('GEN_ERROR:', e.message); process.exit(1); });
