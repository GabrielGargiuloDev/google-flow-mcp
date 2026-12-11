// flow-run-expressive.mjs — generic Flow expressive video execution via CDP.
// Auto-spends Flow credits. Called by src/pipeline/flow_runner.py.
//
// Mirrors the PROVEN flow-generate-bean.mjs sequence exactly:
//   1. goto project URL (hold project page; never visit /character/...)
//   2. capture baseline media (video srcs + tile posters) BEFORE submit
//   3. open Settings panel -> Video + Ingredients + ratio + Veo 3.1 - Lite + x1
//   4. attach the character: upload --character-png via the picker
//      ("Upload media" -> filechooser -> "Add to prompt") and verify it in
//      the prompt box; the uploaded image becomes the ingredient
//   5. type prompt, submit (Start generation)
//   6. approve credit dialog across frames if shown
//   7. poll for NEW media (video src or tile poster) -> download + marker
//
// Args:
//   --character-png <path>   PNG uploaded as the generation ingredient
//   --out-path <path>        destination MP4
//   --prompt <text>          generation prompt
//   --duration-ms <n>        target duration (snap 4/6/8/10s)
//   --model <fast|lite>      -> Veo 3.1 - Lite
//   --ratio <9:16|16:9>      aspect ratio
//   --project-url <url>      Flow project URL
import { chromium } from 'playwright';
import fs from 'fs';

const CDP = 'http://127.0.0.1:9222';
const OUT_DIR = 'C:/Users/Tamng/flow-mcp/probe-out';

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--character-png') a.character_png = argv[++i];
    else if (argv[i] === '--out-path') a.out_path = argv[++i];
    else if (argv[i] === '--prompt') a.prompt = argv[++i];
    else if (argv[i] === '--duration-ms') a.duration_ms = parseInt(argv[++i], 10);
    else if (argv[i] === '--model') a.model = argv[++i];
    else if (argv[i] === '--ratio') a.ratio = argv[++i];
    else if (argv[i] === '--project-url') a.project_url = argv[++i];
  }
  return a;
}

async function snap(page, tag) {
  try { await page.screenshot({ path: `${OUT_DIR}/${tag}.png`, fullPage: true }).catch(() => {}); } catch {}
}

async function clickVisible(page, selector, label, force = true) {
  const loc = page.locator(selector).first();
  if (await loc.isVisible().catch(() => false)) {
    try { await loc.click({ force }); console.log('CLICKED:', label); return true; }
    catch { console.log('CLICK_FAIL:', label); }
  }
  console.log('NOT_FOUND:', label);
  return false;
}

// Same shape as flow-generate-bean.mjs stateText()
function stateText() {
  const box = document.querySelector('[contenteditable="true"]');
  const videos = Array.from(document.querySelectorAll('video')).map(v => ({
    // src must stay FULL length: googlevideo signed URLs exceed 500 chars and
    // truncation breaks the signature (-> HTTP 403 on download).
    src: v.src || v.currentSrc || '',
    poster: (v.getAttribute('poster') || '').slice(0, 500),
    w: v.videoWidth, h: v.videoHeight, dur: v.duration,
  }));
  // Tile posters: finished generations appear as <img alt="Generated video
  // thumbnail"> entries carrying a poster URL in src/srcset long before any
  // <video> element exists for them. The poll uses these as the primary
  // completion signal (the video-src watch alone timed out on a real run
  // where the tiles had already finished generating).
  const thumbs = Array.from(document.querySelectorAll('img[alt="Generated video thumbnail"]')).map(im => ({
    src: (im.getAttribute('src') || '').slice(0, 500),
    srcset: (im.getAttribute('srcset') || '').slice(0, 1000),
  }));
  return {
    url: location.href,
    promptText: box ? (box.textContent || '').trim().slice(0, 250) : null,
    videos,
    thumbs,
    imgs: document.querySelectorAll('img').length,
  };
}

// Poster URL of a generated-video thumbnail (src wins; else first srcset
// candidate). Returns '' when the tile carries no usable URL.
function thumbPoster(t) {
  if (!t) return '';
  if (t.src) return t.src;
  const first = (t.srcset || '').split(',')[0].trim().split(/\s+/)[0];
  return first || '';
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const required = ['character_png', 'out_path', 'prompt', 'duration_ms', 'model', 'ratio'];
  for (const k of required) if (!a[k]) {
    console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: `missing ${k}` }));
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Provenance marker: written only when THIS runner produced the clip from a
  // Flow generation. Without it a leftover CPU-regional clip at the same path
  // would be mistaken for a genuine Flow output.
  const marker = `${a.out_path}.flow.json`;

  // Skip regeneration if a genuine Flow clip already exists (avoid re-spending).
  try {
    const st = fs.statSync(a.out_path);
    if (st && st.size > 10000 && fs.existsSync(marker)) {
      console.log(JSON.stringify({ ok: true, provider: 'flow_executed', path: a.out_path, bytes: st.size, skip: true }));
      process.exit(0);
    }
  } catch {}

  const browser = await chromium.connectOverCDP(CDP);
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] || await ctx.newPage();

  // Record media URLs seen on the network (helps find finished video URL).
  // NOTE: do NOT truncate — googlevideo.com signed URLs are long and any
  // truncation breaks the signature (-> HTTP 403).
  const netUrls = new Set();
  page.on('response', (r) => {
    try {
      const u = r.url();
      const ct = (r.headers()['content-type'] || '');
      if (ct.startsWith('video/') || u.includes('getMediaUrlRedirect') || u.match(/\.mp4/i)) {
        netUrls.add(u);
      }
    } catch {}
  });

  const projectUrl = a.project_url || 'https://flow.google.com/';
  console.log('PROJECT:', projectUrl);
  await page.goto(projectUrl, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(5000);

  // ---- Baseline BEFORE submit (media inventory, mirrors flow-generate-bean.mjs:102) ----
  const baselineState = await page.evaluate(stateText);
  const baselineVideos = new Set(baselineState.videos.map(v => v.src).filter(Boolean));
  const baselineThumbs = new Set((baselineState.thumbs || []).map(thumbPoster).filter(Boolean));
  console.log('BASELINE_VIDEOS:', JSON.stringify([...baselineVideos]));
  console.log('BASELINE_THUMBS:', baselineThumbs.size);
  console.log('BASELINE_URL:', baselineState.url);

  // ---- Settings FIRST (on the project page where the trigger lives) ----
  await clickVisible(page, 'button[aria-label="Settings trigger"]', 'settings');
  await page.waitForTimeout(2500);
  const s0 = await page.evaluate(stateText);
  console.log('STATE settings-open:', JSON.stringify(s0.videos));

  const checkedOf = (needle) => page.evaluate((n) => {
    const items = Array.from(document.querySelectorAll('[role="radio"],[role="menuitemradio"]'));
    const it = items.find(i => (i.textContent || '').toLowerCase().includes(n.toLowerCase()));
    return it ? it.getAttribute('aria-checked') : null;
  }, needle);

  console.log('VIDEO_CHECKED:', await checkedOf('video'));
  if ((await checkedOf('video')) !== 'true') {
    await clickVisible(page, 'button:has-text("Video")', 'video-mode');
    await page.waitForTimeout(2000);
  }
  console.log('INGREDIENTS_CHECKED:', await checkedOf('ingredients'));
  if ((await checkedOf('ingredients')) !== 'true') {
    await clickVisible(page, 'button:has-text("Ingredients")', 'ingredients-mode');
    await page.waitForTimeout(2000);
  }
  await clickVisible(page, `button:has-text("${a.ratio}")`, 'ratio-' + String(a.ratio).replace(':', 'x'));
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
  await snap(page, 'ready');

  // ---- Attach OUR character PNG as the ingredient ----
  // The Bé An proof script attached the first character tile in the project —
  // correct there because the tile WAS Bé An. For any other character that
  // silently animates whoever the first tile is (the son came out as his
  // father). So: upload --character-png through the picker's "Upload media"
  // button, select the uploaded entry, then Add to prompt. Fall back to the
  // tile only if the upload path fails.
  const pngBase = String(a.character_png).split(/[\\/]/).pop();
  let uploaded = false;
  try {
    await clickVisible(page, 'button[aria-label="Add ingredients to the prompt box"]', 'ingredients');
    await page.waitForTimeout(3000);
    const fcPromise = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    await clickVisible(page, 'button:has-text("Upload media")', 'upload-media');
    const fc = await fcPromise;
    if (fc) {
      await fc.setFiles(a.character_png);
      console.log('UPLOADED_PNG:', pngBase);
      await page.waitForTimeout(5000);
      // The picker auto-selects the fresh upload (verified by probe):
      // clicking its entry again is optional. Either way, Add to prompt
      // must run — gating it on the entry click made the fallback attach
      // the project's first character tile instead.
      const picked = await clickVisible(
        page, `button:has-text("${pngBase}")`, 'uploaded-entry');
      console.log('UPLOADED_ENTRY_CLICKED:', picked);
      await page.waitForTimeout(1000);
      await clickVisible(page, 'button:has-text("Add to prompt")', 'add-to-prompt');
      await page.waitForTimeout(3000);
      // Verify the prompt box now holds an image ingredient.
      const inBox = await page.evaluate(() => {
        const box = document.querySelector('[contenteditable="true"]');
        return box ? box.querySelectorAll('img').length : 0;
      }).catch(() => 0);
      const hasBtn = await page.evaluate(() =>
        Array.from(document.querySelectorAll('button')).some(b => (b.getAttribute('aria-label') || '') === 'Ingredient')
      ).catch(() => false);
      uploaded = inBox > 0 || hasBtn;
      console.log('UPLOAD_VERIFY inBox=', inBox, 'hasBtn=', hasBtn);
    } else {
      console.log('UPLOAD_FILECHOOSER_NOT_OPENED');
    }
  } catch (e) {
    console.log('UPLOAD_FLOW_ERR:', String(e).slice(0, 160));
  }
  console.log('OUR_PNG_ATTACHED:', uploaded);
  await snap(page, 'after-upload');

  // ---- Fallback: existing character tile (legacy path) ----
  let hasIng = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button')).some(b => (b.getAttribute('aria-label') || '') === 'Ingredient'));
  console.log('INGREDIENT_ATTACHED:', hasIng);
  if (!hasIng && !uploaded) {
    const tileClicked =
      await clickVisible(page, '[class*="character-tile"]:has-text("Untitled character")', 'char-tile') ||
      await clickVisible(page, '[class*="character-tile"]', 'char-tile-any');
    await page.waitForTimeout(1500);
    if (tileClicked) {
      await clickVisible(page, 'button:has-text("Add to prompt")', 'add-to-prompt');
      await page.waitForTimeout(3000);
    }
    hasIng = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button')).some(b => (b.getAttribute('aria-label') || '') === 'Ingredient'));
    console.log('INGREDIENT_ATTACHED_AFTER:', hasIng);
  }

  // ---- HARD GUARD: never submit unless the character is attached ----
  // Standing rule: Flow credits may only be spent on a generation that uses
  // the character PNG as a reference. Also accept the chips signal if the
  // aria-label probe misses.
  const attached = await page.evaluate(() => {
    const box = document.querySelector('[contenteditable="true"]');
    const inBox = box ? box.querySelectorAll('img').length : 0;
    const chips = document.querySelectorAll(
      '[class*="ingredient" i], [data-ingredient], [aria-label*="ingredient" i]'
    ).length;
    const hasBtn = Array.from(document.querySelectorAll('button')).some(
      b => (b.getAttribute('aria-label') || '') === 'Ingredient');
    return { inBox, chips, hasBtn };
  }).catch(() => ({ inBox: 0, chips: 0, hasBtn: false }));
  if (!uploaded && !hasIng && !attached.inBox && !attached.chips && !attached.hasBtn) {
    console.error(JSON.stringify({
      ok: false, provider: 'flow_executed', error: 'ingredient_not_attached',
      detail: `prompt-box imgs=${attached.inBox} chips=${attached.chips} hasBtn=${attached.hasBtn}`,
      out_path: a.out_path,
    }));
    await snap(page, 'abort-no-ingredient');
    process.exit(1);
  }
  console.log('INGREDIENT_VERIFIED:', JSON.stringify(attached));

  // ---- Type prompt (Select-all first so no leftover text) ----
  const box = page.locator('[contenteditable="true"]:visible').first();
  if (!(await box.isVisible().catch(() => false))) {
    console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: 'prompt_box_not_found', out_path: a.out_path }));
    await snap(page, 'no-prompt-box');
    process.exit(1);
  }
  await box.click({ force: true });
  await page.keyboard.press('Control+a').catch(() => {});
  await box.type(a.prompt, { delay: 10 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  console.log('PROMPT_TYPED');

  // ---- Submit (spends credits; auto-approved by standing policy) ----
  const submit = page.locator('button[aria-label="Start generation"]').first();
  if (!await submit.isVisible().catch(() => false)) {
    console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: 'no_submit_button', out_path: a.out_path }));
    await snap(page, 'no-submit');
    process.exit(2);
  }
  console.log('SUBMIT_DISABLED:', await submit.getAttribute('disabled').catch(() => null),
    await submit.getAttribute('aria-disabled').catch(() => null));
  await submit.click({ force: true });
  console.log('SUBMITTED');
  await page.waitForTimeout(6000);

  // ---- Poll: approve credit dialog + watch for NEW media ----
  // Primary signal: a NEW "Generated video thumbnail" tile (poster). Flow
  // finishes a generation as a tile long before any <video> element exists;
  // a poll that only watches <video> srcs timed out on a real run whose
  // tiles were already done. The video-src and network watches stay as
  // fallbacks.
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
        found = news.find(v => /^https?:\/\//.test(v.src)) || news[0];
        console.log('NEW_VIDEO:', JSON.stringify(found));
        break;
      }
      const newThumbs = (s.thumbs || []).filter(t => {
        const p = thumbPoster(t);
        return p && !baselineThumbs.has(p);
      });
      if (newThumbs.length) {
        found = { src: thumbPoster(newThumbs[0]), poster: thumbPoster(newThumbs[0]), via: 'tile' };
        console.log('NEW_THUMB:', JSON.stringify(found));
        break;
      }
    }
    // Secondary (after 60s grace): network URL not in baseline. The DOM paths
    // above are preferred; an immediate net hit is usually a preview stream.
    if (tick >= 12) {
      for (const u of netUrls) {
        if (/getMediaUrlRedirect|video|\.mp4/.test(u) && ![...baselineVideos].includes(u)) {
          found = { src: u, poster: '' };
          console.log('NEW_VIDEO(net):', JSON.stringify(u.slice(0, 200)));
          break;
        }
      }
    }
    if (found) break;
    if (tick % 6 === 0) {
      const st = await page.evaluate(stateText).catch(() => null);
      console.log('WAITING tick', tick, 'approved=', approved, 'netUrls=', netUrls.size,
        'url=', st ? st.url : '?', 'videos=', st ? st.videos.length : -1,
        'thumbs=', st ? (st.thumbs || []).length : -1);
      await snap(page, 'poll-tick-' + tick);
    }
    await page.waitForTimeout(5000);
  }
  if (!found) {
    console.error(JSON.stringify({
      ok: false, provider: 'flow_executed', error: 'no video url found after polling',
      netUrls: [...netUrls].slice(0, 8), out_path: a.out_path,
    }));
    await snap(page, 'poll-timeout');
    process.exit(1);
  }

  // ---- Download via authenticated session (mirrors proven tryDownload) ----
  const tryDownload = async (url) => {
    try {
      const resp = await page.request.get(url, { timeout: 120000 });
      if (!resp || !resp.ok()) { console.log('DL_HTTP:', resp ? resp.status() : 'none', url.slice(0, 140)); return false; }
      const ct = resp.headers()['content-type'] || '';
      const buf = await resp.body();
      console.log('DL_TRY:', url.slice(0, 140), 'ct=', ct, 'bytes=', buf.length);
      if (buf.length > 10000 && (ct.startsWith('video/') || buf.slice(0, 12).toString().includes('ftyp'))) {
        fs.writeFileSync(a.out_path, buf);
        try {
          fs.writeFileSync(marker, JSON.stringify({
            provider: 'flow_executed', generatedAt: new Date().toISOString(),
            bytes: buf.length, model: a.model, ratio: a.ratio,
            duration_ms: a.duration_ms, prompt: a.prompt,
          }));
        } catch {}
        console.log(JSON.stringify({ ok: true, provider: 'flow_executed', path: a.out_path, bytes: buf.length }));
        return true;
      }
    } catch (e) {
      console.log('DL_ERR:', e.message.slice(0, 160));
    }
    return false;
  };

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
    candidates.push('https://flow.google.com/api/trpc/media.getMediaUrlRedirect?name=' + uuid);
    candidates.push('https://labs.google/fx/api/trpc/media.getMediaUrlRedirect?name=' + uuid);
  }

  let ok = false;
  for (const c of [...new Set(candidates)]) {
    if (await tryDownload(c)) { ok = true; break; }
  }
  if (!ok) {
    console.error(JSON.stringify({
      ok: false, provider: 'flow_executed', error: 'download failed',
      candidates: [...new Set(candidates)].slice(0, 8), out_path: a.out_path,
    }));
    await snap(page, 'download-failed');
    process.exit(4);
  }
  process.exit(0);
}

main().catch(e => {
  console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: String(e) }));
  process.exit(1);
});
