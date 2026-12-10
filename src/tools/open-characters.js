import { getPage } from '../browser/connect.js';
import { takeScreenshot } from '../utils/screenshots.js';
import { detectPageElements } from '../browser/safe-actions.js';
import { ensureProjectInContext } from '../navigation/project-navigator.js';

// Flow moved from labs.google/fx/tools/flow to flow.google.com, and Characters is
// no longer a top-level route: it is a section inside a project. Enter a project
// first, then click the Characters sidebar item.
export const CHARACTERS_SECTION_WORDS = [
  'Characters', 'Character', 'People', 'Personnages', 'Personaggi',
  'Personajes', '人物', 'キャラクター',
];

export async function enterCharactersSection(page, context = {}) {
  // Step 1: make sure we are inside a project.
  await ensureProjectInContext(page, context);

  if (!page.url().includes('/project/')) {
    // ensureProjectInContext may have left us on the home page; click a project card.
    const clicked = await page.evaluate(() => {
      const links = document.querySelectorAll('a[href*="/project/"]');
      if (!links.length) return false;
      const href = links[0].getAttribute('href');
      if (!href) return false;
      window.location.href = href.startsWith('http') ? href : 'https://flow.google.com' + href;
      return true;
    });
    if (!clicked) {
      const link = page.locator('a[href*="/project/"]').first();
      if (await link.isVisible().catch(() => false)) {
        await link.click();
      } else {
        await takeScreenshot(page, 'no-project-link');
        return { ok: false, reason: 'no_project_link', url: page.url() };
      }
    }
    await page.waitForTimeout(3000);
  }

  // Step 2: click the Characters item in the project sidebar.
  const candidates = [];
  for (const word of CHARACTERS_SECTION_WORDS) {
    candidates.push(
      `nav [role="tab"]:has-text("${word}")`,
      `nav button:has-text("${word}")`,
      `nav a:has-text("${word}")`,
      `[class*="sidebar"] button:has-text("${word}")`,
      `[class*="sidebar"] a:has-text("${word}")`,
      `button[role="tab"]:has-text("${word}")`,
      `[aria-label*="${word}"]`,
    );
  }

  for (const sel of candidates) {
    try {
      const el = page.locator(sel).first();
      if (await el.isVisible().catch(() => false)) {
        await el.click();
        await page.waitForTimeout(2000);
        return { ok: true, url: page.url(), selector: sel };
      }
    } catch { /* try next */ }
  }

  await takeScreenshot(page, 'characters-sidebar-not-found');
  const elements = await detectPageElements(page);
  return {
    ok: false,
    reason: 'sidebar_item_not_found',
    url: page.url(),
    buttons: elements.buttons.map(b => b.text).filter(Boolean),
  };
}

export async function handleOpenCharacters(args = {}) {
  const page = getPage();

  const nav = await enterCharactersSection(page, {
    name: args.project_name,
    campaign: args.campaign,
  });

  if (!nav.ok) {
    return {
      status: 'discovery_needed',
      message: `Could not reach the Characters section (${nav.reason}).`,
      url: nav.url,
      buttons: nav.buttons || [],
      screenshot: await takeScreenshot(page, 'characters-failed'),
    };
  }

  const elements = await detectPageElements(page);
  const screenshot = await takeScreenshot(page, 'characters-page');

  return {
    status: 'opened',
    url: nav.url,
    title: await page.title(),
    fileInputAvailable: elements.inputs.some(i => i.type === 'file'),
    elements,
    screenshot,
  };
}
