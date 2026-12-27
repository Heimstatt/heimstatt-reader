// Tests speed reading against a running Jellyfin, documents from make_speed_pdfs.py.
// JF_URL, JF_USER, JF_PW_FILE, JF_MIXED, JF_SCAN, JF_BROKEN (item ids), SHOTS. Usage: node speed.cjs desktop|mobile
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const { JF_URL: J, JF_USER: USER, JF_MIXED, JF_SCAN, JF_BROKEN, SHOTS = '.' } = process.env;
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
  // record every change of the display with its time
  await page.addInitScript(() => {
    window.seen = [];
    setInterval(() => {
      const root = document.querySelector('.pdfPlayerSpeed:not(.hide)');
      if (!root) return;
      const notice = root.querySelector('.pdfPlayerSpeedNotice:not(.hide)');
      const text = notice ? `[${notice.textContent}]` : root.querySelector('.pdfPlayerSpeedWord').textContent;
      if (window.seen.at(-1)?.text !== text) window.seen.push({ text, time: performance.now() });
    }, 5);
  });
  const shot = name => page.screenshot({ path: `${SHOTS}/speed-${mode}-${name}.png` });
  const word = () => page.locator('.pdfPlayerSpeedWord').textContent();
  const wait = text => page.waitForFunction(t => window.seen.at(-1)?.text === t, text, { timeout: 15000 }).then(() => true, () => false);
  const press = name => page.locator(`.pdfPlayerSpeed${name}`).click();
  const speedButton = page.locator('#pdfPlayer button[title="Speed reading"]');
  const showControls = async () => {
    if (mode === 'mobile') { const { width, height } = page.viewportSize(); await page.touchscreen.tap(width / 2, height / 2); } else await page.mouse.move(300 + Math.random() * 99, 300);
    await page.waitForTimeout(350);
  };
  const open = async id => {
    await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), id);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    await page.locator('#pdfPlayer .page[data-page-number="1"] canvas').waitFor(); // until the controls are hidden, a tap would hide them otherwise
    // until the controls are hidden, a tap would hide them otherwise
    await page.waitForFunction(() => document.querySelector('.bookOsdRow').style.opacity === '0'); await page.waitForTimeout(300);
  };

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  await open(JF_SCAN);
  check('no button for a document without text', await speedButton.count() === 0);

  await open(JF_MIXED);
  check('button for a document with text', await speedButton.count() === 1);
  await showControls(); await shot('button');
  await speedButton.click();
  check('starts paused at the first word', await wait('First') && (await page.waitForTimeout(600), await word()) === 'First');
  const place = () => page.evaluate(() => {
    const [l, p, r] = ['Left', 'Pivot', 'Right'].map(n => document.querySelector(`.pdfPlayerSpeed${n}`).getBoundingClientRect());
    return { center: p.left + p.width / 2, start: l.left, end: r.right, gapL: p.left - l.right, gapR: r.left - p.right, width: innerWidth, height: document.querySelector('.pdfPlayerSpeedWord').offsetHeight }; });
  const first = await place();
  await shot('word');

  // 300 words per minute, measured without the first word
  await press('Stage'); await wait('Rechtsschutzversicherungsgesellschaft');
  await press('Stage');
  const long = await place(); await shot('long');
  check('highlighted letter stays in place', Math.abs(first.center - long.center) < 1 && first.height === long.height, `${first.center} ${long.center}`);
  check('long word fits', long.start >= 0 && long.end <= long.width, JSON.stringify(long));
  check('no gaps in the word', [first.gapL, first.gapR, long.gapL, long.gapR].every(g => Math.abs(g) < 1.5));
  const seen = (await page.evaluate(() => window.seen)).filter(s => s.text);
  const texts = seen.map(s => s.text);
  check('reading order, divided word joined', texts.join(' ').startsWith('First words of page one. The magazine goes on here. Third sentence'), texts.join(' '));
  const time = w => { const i = texts.indexOf(w); return seen[i + 1].time - seen[i].time; };
  check('200 ms per word, longer at the end of a sentence', Math.abs(time('words') - 200) < 60 && Math.abs(time('one.') - 500) < 80, `${time('words').toFixed()} ${time('one.').toFixed()}`);

  await press('Back'); check('back to the start of the sentence', await wait('Third'), await word());
  await press('Back'); check('back one sentence', await wait('The'), await word());
  await press('Forward'); check('forward one sentence', await wait('Third'), await word());

  for (let i = 0; i < 4; i++) await press('Faster');
  check('speed is shown and saved', await page.locator('.pdfPlayerSpeedWpm').textContent() === '400 words/min' &&
    await page.evaluate(() => JSON.parse(localStorage[Object.keys(localStorage).find(k => k.endsWith('-pdfPlayer'))]).wpm) === 400);
  if (mode === 'desktop') {
    // the last click was on "Faster", space still has to start reading
    await page.keyboard.press('Space'); await page.waitForTimeout(100);
    check('space starts after a click on another button', await page.locator('.pdfPlayerSpeedPlay .pause').count() === 1 && await page.locator('.pdfPlayerSpeedWpm').textContent() === '400 words/min');
  } else await press('Play');

  check('page without text is announced', await wait('[Page 2 without text]')); await shot('notice');
  check('then page 3', await wait('Page') && await page.locator('.pdfPlayerSpeedPage').textContent() === '3 / 8');
  check('several pages are announced at once', await wait('[Pages 4 to 6 without text]'));
  check('stops at the end', await wait('[End of the document]') && await page.locator('.pdfPlayerSpeedPlay .play_arrow').count() === 1, JSON.stringify(await page.evaluate(() => window.seen.at(-1))));
  await press('Back'); check('back from the end', await wait('Page'), await word());
  await press('Close');
  // two pages side by side are named after the left one
  check('closing shows the page reached', await page.locator('.pdfPlayerPageLabel').textContent() === (mode === 'desktop' ? '6 / 8' : '7 / 8'), await page.locator('.pdfPlayerPageLabel').textContent());
  await page.waitForTimeout(400); await shot('closed');
  if (mode === 'desktop') {
    await showControls(); await speedButton.click();
    check('continues at the last word on the right page', await word() === 'Page' && await page.locator('.pdfPlayerSpeedPage').textContent() === '7 / 8');
    await page.keyboard.press('ArrowLeft');
    check('back skips pages without text', await wait('[Pages 4 to 6 without text]') && await wait('Page') && await page.locator('.pdfPlayerSpeedPage').textContent() === '3 / 8');
    await page.keyboard.press('Escape');
    check('escape only closes speed reading', await page.locator('#pdfPlayer').count() === 1 && await page.locator('.pdfPlayerSpeed.hide').count() === 1);
  }
  await page.waitForTimeout(800);
  await page.goBack(); await page.waitForFunction(() => !document.getElementById('pdfPlayer')); await page.waitForTimeout(1000);
  const pos = await page.evaluate(async id => (await ApiClient.getItem(ApiClient.getCurrentUserId(), id)).UserData.PlaybackPositionTicks, JF_MIXED);
  check('position is saved', pos === (mode === 'desktop' ? 10000 : 60000), String(pos));
  check('no errors of the reader', errors.length === 0, errors.join(' | '));

  // page 3 of this document cannot be loaded, its errors in the console are expected
  await open(JF_BROKEN); await showControls(); await speedButton.click(); await wait('First'); await press('Play');
  check('broken page is named, not called empty', await wait('[Page 2 without text. The text of page 3 could not be read]'), JSON.stringify(await page.evaluate(() => window.seen.at(-1))));
  await page.waitForTimeout(1800);
  check('and stops there', await page.evaluate(() => window.seen.at(-1).text.includes('could not be read')) && await page.locator('.pdfPlayerSpeedPlay .play_arrow').count() === 1 && await page.locator('.pdfPlayerSpeedNotice:not(.hide)').count() === 1);
  await shot('broken');
  // pdf.js ends the document at such a page, test/speedReader.test.mjs covers one in the middle
  await press('Play'); check('goes on when asked to', await wait('[End of the document]'));
  await browser.close();
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('ERR', e.message.slice(0, 600)); process.exit(2); });
