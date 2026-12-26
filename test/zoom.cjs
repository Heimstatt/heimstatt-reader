// Prints position and bitmap size of the shown pages after pinch, pan, double tap and rotation, to compare two versions.
// Same variables as e2e.cjs, PLAYWRIGHT is required. Usage: node zoom.cjs
const { chromium, devices } = require(process.env.PLAYWRIGHT); const fs = require('fs');
const { JF_URL: J, JF_USER: USER = 'probe', JF_ITEM: ITEM, SHOTS } = process.env; const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  const page = await ctx.newPage(); page.setDefaultTimeout(12000); const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150))); page.on('console', m => { if (/PdfPlayer|pdf/i.test(m.text()) || m.type() === 'error') errs.push(m.text().slice(0, 150)); });
  await page.goto(`${J}/web/#/login`); await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW); await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);
  await page.evaluate(id => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), id), ITEM);
  await page.goto(`${J}/web/#/details?id=${ITEM}`); await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
  await page.locator('#pdfPlayer .page[data-page-number="1"] canvas').waitFor(); await page.waitForTimeout(1500);
  const cdp = await ctx.newCDPSession(page);
  const geo = () => page.evaluate(() => { const r = e => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(v => Math.round(v * 10) / 10).join(' '); };
    const shown = [...document.querySelectorAll('#pdfPlayer .page')].filter(p => { const b = p.getBoundingClientRect(); return b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight; });
    return { pages: shown.map(p => ({ n: p.dataset.pageNumber, page: r(p), canvases: [...p.querySelectorAll('canvas')].map(c => `${c.className || 'main'} ${r(c)} px ${c.width}x${c.height}`) })), alive: [...document.querySelectorAll('#pdfPlayer .pdfViewer canvas')].filter(c => c.width).length }; });
  const step = async name => { await page.waitForTimeout(900); console.log(name, JSON.stringify(await geo(), null, 1)); await page.screenshot({ path: `${SHOTS}/zoom-${name}.png` }); };
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const pinch = async (from, to) => { const cx = 195, cy = 330; const at = d => [[cx - d, cy], [cx + d, cy]];
    await touch('touchStart', at(from)); for (let i = 1; i <= 8; i++) { await touch('touchMove', at(from + (to - from) * i / 8)); await page.waitForTimeout(30); } await touch('touchEnd', []); };
  await step('fit');
  const t0 = Date.now(); await pinch(30, 150); await step('pinch-in');
  await touch('touchStart', [[200, 400]]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[200 - i * 15, 400 - i * 15]]); await page.waitForTimeout(30); } await touch('touchEnd', []); await step('panned');
  await pinch(170, 20); await step('pinch-out');
  await page.touchscreen.tap(195, 330); await page.waitForTimeout(80); await page.touchscreen.tap(195, 330); await step('double-tap');
  await page.touchscreen.tap(195, 330); await page.waitForTimeout(80); await page.touchscreen.tap(195, 330); await step('double-tap-back');
  for (let i = 0; i < 14; i++) { await page.touchscreen.tap(370, 330); await page.waitForTimeout(450); } await step('page15-landscape');
  await page.setViewportSize({ width: 844, height: 390 }); await step('rotated-spread');
  console.log('errors', JSON.stringify(errs)); await browser.close();
})().catch(e => { console.error('ERR', e.message.slice(0, 500)); process.exit(2); });
