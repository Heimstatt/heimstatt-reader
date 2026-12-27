// Tests the search against a running Jellyfin, documents from make_speed_pdfs.py.
// JF_URL, JF_USER, JF_PW_FILE, JF_MIXED, JF_SCAN, JF_BROKEN (item ids), SHOTS. Usage: node search.cjs desktop|mobile
// DIST: serve the web files from this directory instead of the installed plugin.
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_MIXED, JF_SCAN, JF_BROKEN, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); };

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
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
  const shot = name => page.screenshot({ path: `${SHOTS}/search-${mode}-${name}.png` });
  const button = page.locator('#pdfPlayer .bookOsd button[title="Search in the document"]');
  const input = page.locator('.pdfPlayerSearchInput');
  const result = () => page.locator('.pdfPlayerSearchResult').textContent();
  const waitResult = text => page.waitForFunction(t => document.querySelector('.pdfPlayerSearchResult').textContent === t, text, { timeout: 6000 }).then(() => true, () => false);
  const current = () => page.evaluate(() => Number(document.querySelector('.pdfPlayerSlider').value));
  const waitPage = n => page.waitForFunction(i => Number(document.querySelector('.pdfPlayerSlider').value) === i, n, { timeout: 5000 }).then(() => true, () => false);
  // the colored match has to be on the screen, below the search bar and above the text on the canvas
  const selected = async () => {
    await page.locator('.textLayer .highlight.selected').first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(150);
    return page.evaluate(() => {
      const bar = document.querySelector('.pdfPlayerSearch').getBoundingClientRect();
      const marks = [...document.querySelectorAll('.textLayer .highlight.selected')];
      return { text: marks.map(m => m.textContent).join('|'), page: Number(marks[0]?.closest('.page').dataset.pageNumber),
        visible: marks.length > 0 && marks.every(m => { const r = m.getBoundingClientRect(); return r.width > 2 && r.height > 2 && r.top >= bar.bottom - 1 && r.bottom <= innerHeight && r.left >= -1 && r.right <= innerWidth + 1; }) };
    });
  };
  const showControls = async () => {
    if (mode === 'mobile') { const { width, height } = page.viewportSize(); await page.touchscreen.tap(width / 2, height / 2); } else await page.mouse.move(300 + Math.random() * 99, 300);
    await page.waitForTimeout(350);
  };
  const open = async id => {
    await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), id);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    await page.locator('#pdfPlayer .page[data-page-number="1"] canvas').waitFor();
    // until the controls are hidden, a tap would hide them otherwise
    await page.waitForFunction(() => document.querySelector('.bookOsdRow').style.opacity === '0'); await page.waitForTimeout(300);
  };

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  await open(JF_MIXED);
  const width = () => page.evaluate(() => document.querySelector('#pdfPlayer .page[data-page-number="1"]').getBoundingClientRect().width);
  const before = await width();
  // with two pages side by side the current page is the left one
  const left = n => mode === 'desktop' ? n - 1 : n;
  await showControls(); await shot('button');
  const row = await page.evaluate(() => { const r = [...document.querySelectorAll('.bookOsdRow')][0]; return { over: r.scrollWidth - r.clientWidth, last: Math.max(...[...r.querySelectorAll('button')].map(b => b.getBoundingClientRect().right)), width: innerWidth }; });
  check('all buttons fit', row.over <= 0 && row.last <= row.width, JSON.stringify(row));
  await button.click();
  check('opens with the field focused', await input.evaluate(i => i === document.activeElement));
  check('nothing is read before there is a query', await result() === '');

  await input.fill('page');
  check('counts the matches of all pages', await waitResult('1 / 3'), await result());
  let match = await selected(); await shot('match');
  check('match is colored and visible', match.visible && match.text.toLowerCase() === 'page' && match.page === 1, JSON.stringify(match));
  await page.keyboard.press('Enter');
  check('Enter goes to the next match', await waitResult('2 / 3') && await waitPage(left(3)), `${await result()} page ${await current()}`);
  match = await selected();
  check('it is colored there as well', match.visible && match.page === 3, JSON.stringify(match));
  await page.locator('.pdfPlayerSearchNext').click();
  check('button goes to the next match', await waitResult('3 / 3') && await waitPage(left(7)), `${await result()} page ${await current()}`);
  await page.locator('.pdfPlayerSearchNext').click();
  check('starts again after the last one', await waitResult('1 / 3') && await waitPage(1));
  await input.focus(); await page.keyboard.press('Shift+Enter');
  check('Shift+Enter goes back', await waitResult('3 / 3'), await result());

  await input.fill('jl0+- '); await page.waitForTimeout(500);
  check('keys of the reader are typed into the field', await input.inputValue() === 'jl0+- ' && await page.locator('#pdfPlayer').count() === 1);
  await input.fill(''); await page.keyboard.type('MAGAZINE');
  check('finds a word divided at the end of a line', await waitResult('1 / 1') && await waitPage(1), await result());
  match = await selected(); await shot('divided');
  check('both parts are colored', match.visible && match.text === 'maga-|zine', JSON.stringify(match));
  for (const [query, name] of [['.*', 'signs of a pattern'], ['<img src=x onerror=alert(1)>', 'markup'], ['((((', 'open brackets'], ['a'.repeat(500), 'very long input']]) {
    await input.fill(query); check(`no match and no error for ${name}`, await waitResult('No matches'), await result());
  }
  check('markup stays text', await page.locator('#pdfPlayer img').count() === 0);
  await input.fill(''); await page.waitForTimeout(400);
  check('empty field clears result and colors', await result() === '' && await page.locator('.textLayer .highlight').count() === 0);

  // zoomed in, the match has to be scrolled into view
  await input.fill('seven'); await waitResult('1 / 1'); await waitPage(left(7));
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  check('Escape closes only the search', await page.locator('.pdfPlayerSearch').isHidden() && await page.locator('#pdfPlayer').count() === 1 && await page.locator('.textLayer .highlight').count() === 0);
  const after = await page.evaluate(() => document.querySelector('#pdfPlayer .page[data-page-number="7"]').getBoundingClientRect().width);
  check('page has its size back', Math.abs(before - after) < 1, `${before} ${after}`);
  for (let i = 0; i < 5; i++) await page.keyboard.press('+');
  await page.waitForTimeout(500);
  await page.evaluate(() => { const c = document.querySelector('.pdfPlayerContainer'); c.scrollTop = c.scrollHeight; c.scrollLeft = c.scrollWidth; });
  const zoomed = await page.evaluate(() => document.querySelector('#pdfPlayer .page[data-page-number="7"]').getBoundingClientRect().width);
  await page.keyboard.press('Control+f');
  check('Ctrl+F opens it again with the last query', await input.isVisible() && await input.inputValue() === 'seven' && await waitResult('1 / 1'));
  match = await selected(); await page.waitForTimeout(400); match = await selected(); await shot('zoomed');
  check('match is scrolled into view when zoomed', match.visible, JSON.stringify(match));
  check('zoom is kept', Math.abs(zoomed - await page.evaluate(() => document.querySelector('#pdfPlayer .page[data-page-number="7"]').getBoundingClientRect().width)) < 1);
  // the letters of the invisible text have to be where the canvas shows them
  await page.locator('.pdfPlayerSearchClose').click(); await page.keyboard.press('0'); await page.waitForTimeout(500);
  check('close button closes it', await page.locator('.pdfPlayerSearch').isHidden());

  await page.waitForTimeout(2500); await showControls(); await page.locator('#pdfPlayer button[title="Page by page"], #pdfPlayer button[title="Continuous scrolling"]').first().click(); await page.waitForTimeout(500);
  await page.keyboard.press('Control+f'); await input.fill('three');
  check('works while scrolling through the pages', await waitResult('1 / 1') && (match = await selected()).visible && match.page === 3, JSON.stringify(match));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(2500); await showControls(); await page.locator('#pdfPlayer button[title="Page by page"], #pdfPlayer button[title="Continuous scrolling"]').first().click();

  await open(JF_SCAN); await page.keyboard.press('Control+f'); await input.fill('page');
  check('says so if there is no text', await waitResult('No text to search'), await result()); await shot('notext');
  check('no errors', errors.length === 0, errors.join(' | '));
  await open(JF_BROKEN); await page.keyboard.press('Control+f'); await input.fill('five');
  check('a broken page does not stop the search', await waitResult('1 / 1'), await result());
  await input.fill('nowhere');
  check('and it ends without a match', await waitResult('No matches'), await result());

  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message); process.exit(2); });
