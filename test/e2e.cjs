// End-to-end test against a running Jellyfin with the plugin installed.
// JF_URL, JF_USER, JF_PW_FILE, JF_ITEM (a PDF with 30 pages, page 15 in landscape), SHOTS (directory)
// Usage: node e2e.cjs desktop|mobile|builtin
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const { JF_URL: J, JF_USER: USER = 'probe', JF_ITEM: ITEM, SHOTS = '.' } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const log = []; // console of the page, shown if a step fails
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); };

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  // errors of the web client itself are only listed: leaving the home page while it loads fails without the plugin, too
  const foreign = [];
  page.on('pageerror', e => (/HeimstattPdfReader/.test(e.stack || '') || !/\/web\//.test(e.stack || '') ? errors : foreign).push((e.stack || e.message).slice(0, 300)));
  page.on('console', m => { log.push(`${m.type()} ${m.text().slice(0, 250)}`); if (m.type() === 'error' && !/favicon|404/.test(m.text())) (m.text().startsWith('[Home]') ? foreign : errors).push(m.text().slice(0, 200)); });
  if (mode === 'builtin') { // the reader script is not available: the built-in player has to take over
    await page.route('**/HeimstattPdfReader/reader.js*', r => r.abort());
  }
  const hosts = new Set();
  let downloadReq = null;
  page.on('request', r => { if (/\/Items\/[^/]+\/Download/.test(r.url())) downloadReq = r; });
  page.on('request', r => { if (r.url().startsWith('http')) hosts.add(new URL(r.url()).host); });
  const shot = name => page.screenshot({ path: `${SHOTS}/${mode}-${name}.png` });
  const label = () => page.locator('.pdfPlayerPageLabel').textContent();
  const waitLabel = text => page.waitForFunction(t => document.querySelector('.pdfPlayerPageLabel')?.textContent === t, text).then(() => true, () => false);
  const opened = () => page.locator('#pdfPlayer').count();
  const play = async () => {
    await page.locator('.btnPlay:not(.hide), .btnReplay:not(.hide)').first().waitFor();
    // with a saved position "play" resumes
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
  };

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' });
  // the form is either shown at once or behind a button next to the user pictures
  await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click();
  await page.waitForURL(/#\/home/);
  // start without a saved position
  await page.evaluate(id => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), id), ITEM);
  await page.goto(`${J}/web/#/details?id=${ITEM}`);
  const depth = await page.evaluate(() => history.length);
  await play();

  if (mode === 'builtin') {
    await page.locator('#pdfPlayer canvas').first().waitFor();
    check('built-in player takes over', await page.locator('.pdfPlayerContainer').count() === 0);
    await shot('open'); await browser.close();
    process.exit(results.every(Boolean) ? 0 : 1);
  }

  await page.locator('#pdfPlayer .page[data-page-number="1"] canvas').waitFor().catch(async e => { await shot('failed'); log.push(await page.evaluate(() => (document.getElementById('pdfPlayer')?.outerHTML || 'no reader').slice(0, 900))); throw e; });
  check('our reader opened', await page.locator('.pdfPlayerContainer').count() === 1 && await opened() === 1);
  check('page 1 of 30', await waitLabel('1 / 30'), await label());
  await page.waitForTimeout(600);
  const ink = await page.evaluate(() => {
    const c = document.querySelector('#pdfPlayer .page[data-page-number="1"] canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n; });
  check('page 1 is drawn', ink > 1000, `${ink} dark pixels`);
  await shot('open');
  // compared with the drawn bitmap, CSS of the web client must not stretch the page
  const ratio = await page.evaluate(() => {
    const p = document.querySelector('#pdfPlayer .page[data-page-number="1"]'); const c = p.querySelector('canvas');
    const r = c.getBoundingClientRect(); const b = p.getBoundingClientRect();
    return { shown: r.height / r.width, page: b.height / b.width, bitmap: c.height / c.width }; });
  check('page is not distorted', Math.abs(ratio.shown / ratio.bitmap - 1) < 0.01 && Math.abs(ratio.page / ratio.bitmap - 1) < 0.01, JSON.stringify(ratio));

  const box = await page.locator('.pdfPlayerContainer').boundingBox();
  check('reader fills the window', box.x === 0 && box.y === 0 && box.width === page.viewportSize().width && box.height === page.viewportSize().height, JSON.stringify(box));

  if (mode === 'mobile') {
    await page.touchscreen.tap(box.width * 0.9, box.height / 2);
    check('tap on the right side turns the page', await waitLabel('2 / 30'), await label());
    await page.waitForTimeout(500);
    await page.touchscreen.tap(box.width * 0.1, box.height / 2);
    check('tap on the left side turns back', await waitLabel('1 / 30'), await label());
    await page.waitForTimeout(2600);
    await page.touchscreen.tap(box.width * 0.92, box.height * 0.12); await page.waitForTimeout(600);
    const shown = await page.locator('#pdfPlayer .bookOsd button').first().evaluate(b => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
    check('tap at the top right shows the controls', shown && await label() === '1 / 30', await label());
    await page.waitForTimeout(2600); // until the controls are hidden again
  } else {
    await page.keyboard.press('ArrowRight');
    check('arrow key turns the page', await waitLabel('2 / 30') || await waitLabel('3 / 30'), await label());
    await page.keyboard.press('End');
    check('end key', await waitLabel('30 / 30'), await label());
    await page.keyboard.press('Home');
    await waitLabel('1 / 30');
  }

  const button = title => page.locator(`#pdfPlayer button[title="${title}"]`);
  if (mode === 'mobile') { await page.touchscreen.tap(box.width / 2, box.height / 2); await page.waitForTimeout(400); } else await page.mouse.move(300, 300);
  await button('Page overview').click();
  await page.locator('.pdfPlayerThumbnails:not(.hide) img').first().waitFor();
  await page.waitForTimeout(700);
  await shot('overview');
  check('overview lists all pages', await page.evaluate(() => document.querySelector('.pdfPlayerThumbnailGrid').children.length) === 30);
  await page.locator('.pdfPlayerThumbnailGrid > *').nth(9).click();
  check('overview jumps to page 10', await waitLabel('10 / 30'), await label());

  if (mode === 'desktop') {
    await page.mouse.move(400, 300); await button('Page by page').click();
    await button('Continuous scrolling').waitFor();
    const saved = await page.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith('-pdfPlayer')).map(k => localStorage[k]));
    check('settings are saved per user', saved.length === 1 && JSON.parse(saved[0]).mode === 'scroll', saved.join());
    await page.mouse.move(420, 300); await button('Continuous scrolling').click();
  }
  await page.waitForTimeout(1300);

  await page.goBack();
  await page.waitForFunction(() => !document.getElementById('pdfPlayer'));
  check('back closes the reader and stays on the page', page.url().includes(`details?id=${ITEM}`));
  check('scrolling is unlocked again', !await page.evaluate(() => document.body.classList.contains('noScroll')));
  await page.waitForTimeout(1200);
  const pos = await page.evaluate(async id => (await ApiClient.getItem(ApiClient.getCurrentUserId(), id)).UserData, ITEM);
  check('position is saved', pos.PlaybackPositionTicks === 90000, String(pos.PlaybackPositionTicks));

  const before = await page.evaluate(() => history.state?.idx);
  await page.reload(); await page.waitForTimeout(500);
  await play();
  await page.locator('.pdfPlayerPageLabel').waitFor({ state: 'attached' });
  check('reopens at page 10', await waitLabel('10 / 30'), await label());
  await page.locator('#pdfPlayer .page[data-page-number="10"] canvas').waitFor(); await page.waitForTimeout(500);
  await shot('resume');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('pdfPlayer'));
  await page.waitForTimeout(600);
  check('escape closes, still on the page', page.url().includes(`details?id=${ITEM}`) && await page.evaluate(() => !history.state?.usr?.dialogs?.length));
  // the router has to keep working after we touched the history
  await page.evaluate(() => { location.hash = '#/home'; }); await page.waitForURL(/#\/home/);
  await page.goBack(); await page.waitForTimeout(500);
  check('navigation works afterwards', page.url().includes(`details?id=${ITEM}`), `idx ${before}`);
  check('no script errors of the reader', errors.length === 0, errors.join(' | '));
  if (foreign.length) console.log('note, errors of the web client:', foreign.join(' | '));
  // the web client loads its Chromecast script from there in Chrome, also without the plugin
  hosts.delete('www.gstatic.com');
  check('no access token in the download URL', downloadReq !== null && !/ApiKey|api_key/i.test(downloadReq.url()), downloadReq?.url());
  // report only the scheme, never the token bytes (they would land in the log)
  const authScheme = (downloadReq?.headers()['authorization'] || '').split(' ')[0];
  check('access token sent as a header', /^MediaBrowser$/.test(authScheme) && /Token="/.test(downloadReq?.headers()['authorization'] || ''), `scheme ${authScheme || 'none'}`);
    check('only the own server is contacted', hosts.size === 1 && hosts.has(new URL(J).host), [...hosts].join());
  await browser.close();
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('ERR', e.message.slice(0, 600)); console.error(log.slice(-15).join('\n')); process.exit(2); });
