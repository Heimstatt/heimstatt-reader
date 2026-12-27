// Tests what the readers show when a document cannot be opened, against a running Jellyfin.
// JF_URL, JF_USER, JF_PW_FILE, JF_ITEM (any PDF with 3 pages or more), JF_EPUB, JF_PASSWORD (PDF that needs a password to be opened), SHOTS. Usage: node failure.cjs desktop|mobile
// DIST: serve the web files from this directory instead of the installed plugin.
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_ITEM, JF_EPUB, JF_PASSWORD, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const check = (name, ok, info = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); };

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  let expected; // the readers pass the reason on to Jellyfin
  page.on('pageerror', e => { if (/HeimstattPdfReader/.test(e.stack || '') && e.message !== expected) errors.push(e.message); });
  if (DIST) {
    await page.route(/\/HeimstattPdfReader\//, route => {
      const file = path.join(DIST, new URL(route.request().url()).pathname.split('/HeimstattPdfReader/')[1]);
      return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' }) : route.continue();
    });
  }
  const player = page.locator('#pdfPlayer');
  const message = page.locator('.pdfPlayerMessage');
  const gone = () => player.waitFor({ state: 'detached', timeout: 4000 }).then(() => true, () => false);
  const shown = () => message.waitFor({ timeout: 6000 }).then(() => message.textContent(), () => 'no message');
  const open = async id => {
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    await player.waitFor();
  };
  const position = () => page.evaluate(async id => (await ApiClient.getItem(ApiClient.getCurrentUserId(), id)).UserData, JF_ITEM);

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  await open(JF_PASSWORD);
  check('a password is named as the reason', /password/.test(await shown()), await shown());
  await page.screenshot({ path: `${SHOTS}/failure-${mode}-password.png` });
  if (mode === 'desktop') {
    for (const key of ['ArrowRight', 'End', '+', 'Control+f']) await page.keyboard.press(key);
    check('other keys do nothing', await player.isVisible() && !await page.locator('.pdfPlayerSearch').isVisible());
    await page.keyboard.press('Escape'); check('Escape closes the reader', await gone());
  } else {
    await page.touchscreen.tap(200, 200); await page.waitForTimeout(400);
    check('a tap does nothing', await message.isVisible());
  }
  if (mode === 'mobile') {
    const buttons = page.locator('.pdfPlayerOsd button:visible'); const count = await buttons.count();
    for (let i = 1; i < count - 1; i++) await buttons.nth(i).click({ timeout: 1500 }).catch(() => {});
    check('the buttons do nothing harmful', count > 5 && await message.isVisible() && errors.length === 0, `${count} buttons ${errors.join(' | ')}`);
    await page.screenshot({ path: `${SHOTS}/failure-${mode}-buttons.png` });
  }
  if (await player.count()) { await page.goBack(); check('back closes the reader', await gone()); }

  await page.route(/\/Download/, route => route.fulfill({ body: '%PDF-1.7\n' + 'broken '.repeat(500), contentType: 'application/pdf' }));
  await open(JF_ITEM);
  check('a damaged file has a message', /could not be opened/.test(await shown()), await shown());
  await page.goBack(); check('back closes the reader', await gone()); await page.unroute(/\/Download/);

  // a book that cannot be loaded for a moment keeps its reading position
  await page.evaluate(async id => { const user = ApiClient.getCurrentUserId(); await ApiClient.markUnplayed(user, id); await ApiClient.ajax({ type: 'POST', url: ApiClient.getUrl(`UserItems/${id}/UserData`, { userId: user }), data: JSON.stringify({ PlaybackPositionTicks: 20000 }), contentType: 'application/json' }); }, JF_ITEM);
  check('position is stored', (await position()).PlaybackPositionTicks === 20000);
  // closed as soon as the reader appears, before its code is loaded, and opened again while the first attempt still runs
  const slow = async route => { await new Promise(resolve => setTimeout(resolve, 1500)); await route.fallback().catch(() => {}); };
  await page.route(/HeimstattPdfReader\/chunk|\/Download/, slow);
  await open(JF_ITEM); await page.keyboard.press('Escape');
  check('Escape closes the reader before anything is loaded', await gone());
  check('the position is kept then', (await position()).PlaybackPositionTicks === 20000);
  await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click(); await player.waitFor();
  await page.locator('#pdfPlayer .page[data-page-number="3"] canvas').waitFor(); await page.waitForTimeout(1800);
  const copies = await page.locator('#pdfPlayer .page[data-page-number="3"]').count();
  check('opened again at once it shows the book once', copies === 1 && await player.count() === 1, `page 3 ${copies} times`);
  await page.keyboard.press('Escape'); check('and closes', await gone());
  check('the position is still kept', (await position()).PlaybackPositionTicks > 0, String((await position()).PlaybackPositionTicks));
  await page.unroute(/HeimstattPdfReader\/chunk|\/Download/, slow);

  await page.route(/\/Download/, route => route.abort());
  await open(JF_ITEM);
  check('another failure has its own message', /could not be opened/.test(await shown()), await shown());
  await page.goBack(); check('back closes the reader', await gone()); await page.waitForTimeout(1500);
  const after = await position(); check('the reading position is kept', after.PlaybackPositionTicks === 20000 && !after.Played, JSON.stringify(after));
  expected = (process.env.BROWSER === 'firefox') ? 'NetworkError when attempting to fetch resource.' : 'Failed to fetch';
  await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${JF_EPUB}`);
  await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
  check('an EPUB that cannot be loaded has a message too', /book could not be opened/.test(await shown()), await shown());
  await page.keyboard.press('Escape'); check('Escape closes the EPUB reader', await page.locator('#epubPlayer').waitFor({ state: 'detached', timeout: 4000 }).then(() => true, () => false));
  await page.unroute(/\/Download/); expected = undefined;
  await open(JF_ITEM);
  await page.locator('#pdfPlayer .page[data-page-number="3"] canvas').waitFor(); await page.waitForTimeout(500);
  const visible = await page.evaluate(() => [...document.querySelectorAll('#pdfPlayer .page')].filter(e => { const r = e.getBoundingClientRect(); return r.right > 5 && r.left < innerWidth - 5 && r.bottom > 5 && r.top < innerHeight - 5; }).map(e => Number(e.dataset.pageNumber)));
  check('the book opens again at this position', visible.includes(3) && !visible.includes(1) && !await message.count(), `pages ${visible}, slider ${await page.locator('.pdfPlayerSlider').inputValue()}`);
  check('no errors', errors.length === 0, errors.join(' | '));
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
