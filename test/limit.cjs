// Tests the limit of the search against a running Jellyfin, document from make_large_pdf.py.
// JF_URL, JF_USER, JF_PW_FILE, JF_LARGE (item id), SHOTS. Usage: node limit.cjs desktop|mobile
// DIST: serve the web files from this directory instead of the installed plugin.
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_LARGE, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); };

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  // count the pages whose text is requested from the worker
  await context.addInitScript(() => {
    window.textRequests = 0; const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data, ...rest) { if (data?.action === 'GetTextContent') window.textRequests++; return send.call(this, data, ...rest); };
    window.watch = () => { let last = performance.now(); window.longest = 0; const tick = now => { window.longest = Math.max(window.longest, now - last); last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => { if (/HeimstattPdfReader/.test(e.stack || '')) errors.push(e.message); });
  page.on('console', m => { if (/PdfPlayer/.test(m.text())) errors.push(m.text()); });
  if (DIST) {
    await page.route(/\/HeimstattPdfReader\//, route => {
      const file = path.join(DIST, new URL(route.request().url()).pathname.split('/HeimstattPdfReader/')[1]);
      return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' }) : route.continue();
    });
  }
  const shot = name => page.screenshot({ path: `${SHOTS}/limit-${mode}-${name}.png` });
  const input = page.locator('.pdfPlayerSearchInput');
  const result = () => page.locator('.pdfPlayerSearchResult').textContent();
  const waitResult = text => page.waitForFunction(t => document.querySelector('.pdfPlayerSearchResult').textContent === t, text, { timeout: 6000 }).then(() => true, () => false);
  const current = () => page.evaluate(() => Number(document.querySelector('.pdfPlayerSlider').value));
  const waitPage = n => page.waitForFunction(i => Number(document.querySelector('.pdfPlayerSlider').value) === i, n, { timeout: 5000 }).then(() => true, () => false);
  const open = async id => {
    await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), id);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    await page.locator('#pdfPlayer .page[data-page-number="1"] canvas').waitFor(); await page.evaluate(() => { window.textRequests = 0; });
    // until the controls are hidden, a tap would hide them otherwise
    await page.waitForFunction(() => document.querySelector('.bookOsdRow').style.opacity === '0'); await page.waitForTimeout(300);
  };

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  const requests = () => page.evaluate(() => window.textRequests);
  await open(JF_LARGE);
  await page.keyboard.press('Control+f'); await page.evaluate(() => window.watch());
  const start = Date.now(); await input.fill('Grenzwort');
  check('first match is shown at once', await waitPage(mode === 'mobile' ? 2 : 2), String(await current()));
  check('keeps working while it reads', await page.locator('.pdfPlayerSearch').isVisible());
  await page.waitForFunction(() => /up to page/.test(document.querySelector('.pdfPlayerSearchResult').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const text = await result(); const last = Number(text.match(/page (\d+)/)[1]); const read = await requests();
  check('the reader says where the search ended', /^1 \/ 1, up to page \d+$/.test(text) && last > 500 && last < 1000, `${text} after ${Date.now() - start} ms`);
  check('no page after the limit was read', read <= last + 12, `${read} of 1000`);
  check('the page was never blocked', await page.evaluate(() => window.longest) < 500, `longest pause ${Math.round(await page.evaluate(() => window.longest))} ms`);
  await shot('limit');
  await input.fill('weide'); await page.waitForFunction(() => /\d{4,}, up to/.test(document.querySelector('.pdfPlayerSearchResult').textContent), null, { timeout: 20000 }); await page.waitForTimeout(500);
  check('another word does not read again', await requests() <= read + 4 && await page.evaluate(() => window.longest) < 1000, `${await result()}, longest pause ${Math.round(await page.evaluate(() => window.longest))} ms`);

  const close = async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('#pdfPlayer').waitFor({ state: 'detached' }); };
  await close(); await page.waitForTimeout(800);
  for (const pages of [15, 60, 300]) {
    await open(JF_LARGE); await page.keyboard.press('Control+f'); await input.fill('weide');
    await page.waitForFunction(n => window.textRequests > n, pages, { polling: 10 }); await close(); await page.waitForTimeout(300);
    const atClose = await requests(); await page.waitForTimeout(700);
    check(`closing the book stops the search, ${pages} pages`, atClose < 900 && await requests() === atClose, `${atClose} pages`);
  }
  check('no errors', errors.length === 0, errors.join(' | '));
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
