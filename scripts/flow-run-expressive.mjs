// flow-run-expressive.mjs — generic Flow expressive video execution via CDP.
// Auto-spends Flow credits. Called by src/pipeline/flow_runner.py.
// Args:
//   --character-png <path>   PNG to upload as a Flow character ingredient
//   --out-path <path>        destination MP4
//   --prompt <text>          generation prompt
//   --duration-ms <n>        target duration (snapped to 4/6/8s)
//   --model <fast|lite>      "fast" -> Veo 3.1 - Lite, "lite" -> Veo 3.1 - Lite
//   --ratio <9:16|16:9>      aspect ratio
//   --project-url <url>      optional Flow project URL; defaults to flow.google.com root
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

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

function result(ok, error) {
  return JSON.stringify({ ok, provider: 'flow_executed', path: (globalThis.__OUT__ || ''), error });
}

async function snap(page, tag) {
  try { await page.screenshot({ path: `${OUT_DIR}/${tag}.png`, fullPage: true }).catch(() => {}); } catch {}
}

async function clickVisible(page, selector, label) {
  const loc = page.locator(selector).first();
  if (await loc.isVisible().catch(() => false)) {
    try { await loc.click({ force: true }); console.log('CLICKED:', label); return true; }
    catch { console.log('CLICK_FAIL:', label); }
  }
  console.log('NOT_FOUND:', label);
  return false;
}

async function toggleChecked(page, selector, label) {
  const loc = page.locator(selector).first();
  if (!(await loc.isVisible().catch(() => false))) { console.log('NOT_FOUND:', label); return false; }
  const checked = (await loc.getAttribute('aria-checked').catch(() => null)) === 'true';
  if (!checked) {
    try { await loc.click({ force: true }); console.log('TOGGLED_ON:', label); } catch { console.log('TOGGLE_FAIL:', label); }
  } else { console.log('ALREADY_ON:', label); }
  return true;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const required = ['character_png', 'out_path', 'prompt', 'duration_ms', 'model', 'ratio'];
  for (const k of required) if (!a[k]) { console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: `missing ${k}` })); process.exit(1); }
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

  const projectUrl = a.project_url || 'https://flow.google.com/';
  console.log('PROJECT:', projectUrl);
  await page.goto(projectUrl, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(4000);

  // ---- Ensure we are inside a project: click first /project/ link if on root ----
  try {
    const onProject = page.url().includes('/project/');
    if (!onProject) {
      const projLink = page.locator('a[href*="/project/"]').first();
      if (await projLink.isVisible().catch(() => false)) { await projLink.click({ force: true }); await page.waitForTimeout(4000); }
    }
  } catch {}

  // ---- Open Characters section and upload the PNG ----
  const CHAR_WORDS = ['Characters','Character','People','Personnages','Personaggi','Personajes','人物','キャラクター'];
  let openedChars = false;
  for (const w of CHAR_WORDS) {
    const loc = page.locator(`button, a, [role="button"]`).filter({ hasText: new RegExp(`^${w}$`, 'i') }).first();
    if (await loc.isVisible().catch(() => false)) { await loc.click({ force: true }); openedChars = true; console.log('OPENED_CHARS:', w); await page.waitForTimeout(3000); break; }
  }
  if (!openedChars) {
    // try sidebar item via text contains
    for (const w of CHAR_WORDS) {
      const loc = page.locator(`text=${w}`).first();
      if (await loc.isVisible().catch(() => false)) { await loc.click({ force: true }); openedChars = true; console.log('OPENED_CHARS_TEXT:', w); await page.waitForTimeout(3000); break; }
    }
  }

  // Upload character via file chooser
  let uploaded = false;
  try {
    const chooserPromise = page.waitForEvent('filechooser', { timeout: 15000 }).catch(() => null);
    const uploadBtn = page.locator('button:has-text("Upload")').first();
    if (await uploadBtn.isVisible().catch(() => false)) {
      await uploadBtn.click({ force: true });
      const chooser = await chooserPromise;
      if (chooser) { await chooser.setFiles(a.character_png); await page.waitForTimeout(4000); uploaded = true; console.log('CHAR_UPLOADED'); }
    }
  } catch { console.log('CHAR_UPLOAD_FAIL'); }

  // ---- Return to project / prompt area and attach character as ingredient ----
  await page.waitForTimeout(3000);
  // Open ingredients picker and attach the uploaded character
  try {
    await clickVisible(page, 'button:has-text("Add ingredients to the prompt box")', 'Add ingredients');
    await page.waitForTimeout(2000);
    // click the uploaded character tile (contains the daisy/outfit or just first character tile)
    await clickVisible(page, '[class*="character-tile"]', 'character tile', true);
    await page.waitForTimeout(1000);
    await clickVisible(page, 'button:has-text("Add to prompt")', 'Add to prompt', true);
    await page.waitForTimeout(2000);
  } catch { console.log('INGREDIENT_ATTACH_FAIL'); }

  // ---- HARD GUARD: never submit unless the character is verbatim attached ----
  // Standing rule: Flow credits may only be spent on a generation that uses
  // this character PNG as a reference. If attachment did not land, abort here
  // rather than let Flow generate from text alone.
  const attached = await page.evaluate(() => {
    const box = document.querySelector('[contenteditable="true"]');
    const inBox = box ? box.querySelectorAll('img').length : 0;
    const chips = document.querySelectorAll(
      '[class*="ingredient" i], [data-ingredient], [aria-label*="ingredient" i]'
    ).length;
    return { inBox, chips };
  }).catch(() => ({ inBox: 0, chips: 0 }));
  if (!attached.inBox && !attached.chips) {
    console.error(JSON.stringify({
      ok: false, provider: 'flow_executed', error: 'ingredient_not_attached',
      detail: `prompt-box imgs=${attached.inBox} chips=${attached.chips}`,
      out_path: a.out_path,
    }));
    await snap(page, 'abort-no-ingredient');
    process.exit(1);
  }
  console.log('INGREDIENT_VERIFIED:', JSON.stringify(attached));

  // ---- Settings: Video, Ingredients, ratio, model, count x1 ----
  try { await toggleChecked(page, '[role="radio"]:has-text("Video"), button:has-text("Video")', 'Video'); } catch {}
  await page.waitForTimeout(1000);
  try { await toggleChecked(page, '[role="radio"]:has-text("Ingredients"), button:has-text("Ingredients")', 'Ingredients'); } catch {}
  await page.waitForTimeout(1000);
  // ratio 9:16
  try {
    const ratioBtn = page.locator(`button:has-text("${a.ratio}")`).first();
    if (await ratioBtn.isVisible().catch(() => false)) { await ratioBtn.click({ force: true }); console.log('RATIO:', a.ratio); }
  } catch {}
  await page.waitForTimeout(1000);
  // model: Veo 3.1 - Lite
  try {
    const modelName = a.model === 'lite' ? 'Veo 3.1 - Lite' : 'Veo 3.1 - Lite';
    await clickVisible(page, `button:has-text("${modelName}")`, 'model Veo Lite', true);
    await page.waitForTimeout(1000);
  } catch { console.log('MODEL_SELECT_FAIL'); }

  // ---- Type prompt into contenteditable ----
  try {
    const box = page.locator('[contenteditable="true"]:visible').first();
    if (await box.isVisible().catch(() => false)) {
      await box.click({ force: true });
      await page.keyboard.type(a.prompt, { delay: 10 });
      await page.keyboard.press('Escape');
      console.log('PROMPT_TYPED');
    }
  } catch { console.log('PROMPT_TYPE_FAIL'); }
  await page.waitForTimeout(1000);

  // ---- Submit: Start generation ----
  let submitted = false;
  try {
    const btn = page.locator('button[aria-label="Start generation"]').first();
    if (await btn.isVisible().catch(() => false)) { await btn.click({ force: true }); submitted = true; console.log('SUBMITTED'); }
  } catch {}
  if (!submitted) {
    try { await clickVisible(page, 'button:has-text("Start generation")', 'Start generation', true); submitted = true; } catch {}
  }

  // ---- Approve credit dialog if shown (Approve / Approva) ----
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(3000);
    let approved = false;
    for (const lbl of ['Approve','Approva','Confirm','Start generation']) {
      try {
        const loc = page.locator(`button:has-text("${lbl}")`).first();
        if (await loc.isVisible().catch(() => false)) { await loc.click({ force: true }); approved = true; console.log('APPROVED:', lbl); break; }
      } catch {}
    }
    if (!approved) break;
  }

  // ---- Poll for finished video: baseline captured before submit; after submit,
  // look for a new <video> src on the page, or click the Generated video
  // thumbnail tile (the video only appears after the tile is opened in the
  // detail view — proven in flow-generate-bean.mjs).
  const netUrls = new Set();
  page.on('response', (r) => {
    try {
      const u = r.url();
      const ct = (r.headers()['content-type'] || '');
      if (ct.startsWith('video/') || u.includes('getMediaUrlRedirect') || u.match(/\.mp4/i)) {
        netUrls.add(u.slice(0, 500));
      }
    } catch {}
  });

  // Capture baseline video srcs BEFORE the generation finishes.
  const baselineVideos = new Set();
  try {
    baselineVideos.add(...await page.evaluate(() =>
      Array.from(document.querySelectorAll('video'))
        .map(v => v.src || v.currentSrc || '')
        .filter(Boolean)
    ));
  } catch {}

  let videoUrl = null;
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline && !videoUrl) {
    await page.waitForTimeout(5000);
    try {
      // 1. Check for a new <video> src on the page.
      const current = await page.evaluate(() =>
        Array.from(document.querySelectorAll('video'))
          .map(v => v.src || v.currentSrc || '')
          .filter(Boolean)
      );
      for (const src of current) {
        if (!baselineVideos.has(src) && src) { videoUrl = src; break; }
      }
      // 2. Try clicking the Generated video thumbnail tile if nothing new yet.
      if (!videoUrl) {
        try {
          const tile = page.locator('img[alt="Generated video thumbnail"]').first();
          if (await tile.isVisible().catch(() => false)) {
            await tile.click({ force: true });
            await page.waitForTimeout(6000);
            const afterTile = await page.evaluate(() =>
              Array.from(document.querySelectorAll('video'))
                .map(v => v.src || v.currentSrc || '')
                .filter(Boolean)
            );
            for (const src of afterTile) {
              if (!baselineVideos.has(src) && src) { videoUrl = src; break; }
            }
          }
        } catch {}
      }
      // 3. Fall back to network URLs seen after submit.
      if (!videoUrl) {
        for (const u of netUrls) {
          if (!baselineVideos.has(u)) { videoUrl = u; break; }
        }
      }
    } catch {}
  }
  if (!videoUrl) {
    console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: 'no video url found after polling', out_path: a.out_path }));
    process.exit(1);
  }

  // ---- Download via authenticated session ----
  const resp = await page.request.get(videoUrl, { timeout: 180000 });
  if (!resp.ok()) { console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: `download ${resp.status}`, out_path: a.out_path })); process.exit(1); }
  const buf = await resp.body();
  if (buf.length < 10000) { console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: 'download too small', out_path: a.out_path })); process.exit(1); }
  fs.writeFileSync(a.out_path, buf);
  try {
    fs.writeFileSync(marker, JSON.stringify({
      provider: 'flow_executed', generatedAt: new Date().toISOString(),
      bytes: buf.length, model: a.model, ratio: a.ratio,
      duration_ms: a.duration_ms, prompt: a.prompt,
    }));
  } catch {}
  console.log(JSON.stringify({ ok: true, provider: 'flow_executed', path: a.out_path, bytes: buf.length }));
  process.exit(0);
}

main().catch(e => {
  console.error(JSON.stringify({ ok: false, provider: 'flow_executed', error: String(e) }));
  process.exit(1);
});
