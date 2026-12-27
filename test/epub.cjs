// Tests the EPUB reader against a running Jellyfin, books from make_epubs.py.
// JF_URL, JF_USER, JF_PW_FILE, JF_EPUB, JF_FIXED, JF_RTL (item ids), SHOTS. Usage: node epub.cjs desktop|mobile
// DIST: serve the web files from this directory instead of the installed plugin.
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_EPUB, JF_FIXED, JF_RTL, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const check = (name, ok, info = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); };

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  await context.route(/example\.org/, route => route.fulfill({ body: 'outside', contentType: 'text/html' }));
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [], outside = [], downloads = [];
  page.on('pageerror', e => { if (/HeimstattPdfReader|srcdoc/.test(e.stack || '')) errors.push(e.message); });
  page.on('console', m => { if (/EpubPlayer|Content Security/.test(m.text())) errors.push(m.text()); });
  page.on('request', r => { if (/example\.org/.test(r.url())) outside.push(r.url()); if (/\/Download/.test(r.url())) downloads.push(r.url()); });
  if (DIST) {
    await page.route(/\/HeimstattPdfReader\//, route => {
      const file = path.join(DIST, new URL(route.request().url()).pathname.split('/HeimstattPdfReader/')[1]);
      return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' }) : route.continue();
    });
    await page.route(/\/web\/config\.json/, async route => {
      const response = await route.fetch(); const json = await response.json();
      if (!json.plugins.includes('HeimstattEpubReader')) json.plugins.push('HeimstattEpubReader');
      return route.fulfill({ response, json });
    });
  }
  const shot = name => page.screenshot({ path: `${SHOTS}/epub-${mode}-${name}.png` });
  const osd = title => page.locator(`#epubPlayer .bookOsd button[title="${title}"]`);
  const frame = () => page.frames().find(f => f !== page.mainFrame() && !f.isDetached() && f.parentFrame() === page.mainFrame());
  const percent = () => page.evaluate(() => Number(document.querySelector('#epubPlayer .pdfPlayerSlider').value));
  // the text a reader can see: first and last characters inside of the frame
  const visible = () => frame().evaluate(() => {
    const out = []; const range = document.createRange(); const box = document.querySelector('#view').getBoundingClientRect();
    const walker = document.createTreeWalker(document.querySelector('#content'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const n = walker.currentNode; if (!n.data.trim()) continue; range.selectNodeContents(n);
      const rects = [...range.getClientRects()].filter(r => r.width && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
      if (rects.length) out.push({ text: n.data, all: rects.length === range.getClientRects().length }); }
    return out;
  });
  const sees = async text => { for (let i = 0; i < 30; i++) { if ((await visible().catch(() => [])).some(v => v.text.includes(text))) return true; await page.waitForTimeout(100); } return false; };
  const settle = () => page.waitForTimeout(250);
  const showControls = async () => {
    await page.waitForTimeout(2300);
    if (mode === 'mobile') { const { width, height } = page.viewportSize(); await page.touchscreen.tap(width / 2, height / 2); await page.waitForTimeout(600); } else { await page.mouse.move(400 + Math.random() * 99, 300); await page.waitForTimeout(400); }
  };
  const open = async (id, fresh = true) => {
    if (fresh) await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), id);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide), .page:not(.hide) .btnResume:not(.hide)').first().click();
  };
  const opened = async () => { await page.locator('#epubPlayer iframe').waitFor(); await page.frameLocator('#epubPlayer iframe').locator('html:not(.loading)').waitFor(); await settle(); };

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  await open(JF_EPUB); await opened();
  check('token is not part of the address', downloads.length > 0 && downloads.every(u => !/api_key|ApiKey|token/i.test(u)));
  check('cover is shown', await frame().evaluate(() => { const i = document.querySelector('img'); return i && i.naturalWidth === 600 && i.getBoundingClientRect().height <= innerHeight; }));
  const isolation = await frame().evaluate(async () => {
    const attempt = f => { try { f(); return 'allowed'; } catch (e) { return e.name; } };
    return { origin: window.origin, parent: attempt(() => window.parent.document.title), api: attempt(() => window.parent.ApiClient.accessToken()), storage: attempt(() => localStorage.length), cookie: attempt(() => document.cookie),
      net: await fetch('https://example.org/').then(() => 'allowed', () => 'blocked') };
  });
  check('frame is cut off from Jellyfin and the network', isolation.origin === 'null' && isolation.net === 'blocked' && ['parent', 'api', 'storage', 'cookie'].every(k => isolation[k] === 'SecurityError'), JSON.stringify(isolation));
  check('sandbox allows scripts only', await page.locator('#epubPlayer iframe').getAttribute('sandbox') === 'allow-scripts');
  errors.length = 0; // the blocked request above

  check('cover is in the middle', await frame().evaluate(() => { const r = document.querySelector('img').getBoundingClientRect(); return Math.abs(r.left + r.right - innerWidth) < 4; }));
  await page.keyboard.press('ArrowRight');
  check('next page opens the next chapter', await sees('Eins'));
  await shot('page');
  const first = await visible();
  await page.keyboard.press('ArrowRight'); await settle();
  const second = await visible();
  check('page turned, nothing left out', second.length > 0 && Number(second[0].text.match(/Absatz (\d+)/)?.[1]) - Number(first.at(-1).text.match(/Absatz (\d+)/)?.[1]) <= 1, `${first.at(-1).text.slice(0, 24)} | ${second[0].text.slice(0, 24)}`);
  check('lines are not cut off at the edges', await frame().evaluate(() => { const c = document.querySelector('#content'), v = document.querySelector('#view').getBoundingClientRect(); return [...c.querySelectorAll('p')].every(p => [...p.getClientRects()].every(r => r.right <= v.left + 1 || r.left >= v.right - 1 || (r.left >= v.left - 1 && r.right <= v.right + 1))); }));
  if (mode === 'mobile') {
    const { width, height } = page.viewportSize();
    await page.touchscreen.tap(width * 0.9, height / 2); await page.waitForTimeout(600);
    const third = await visible(); check('tap on the right side turns the page', third[0].text !== second[0].text);
    await page.touchscreen.tap(width * 0.1, height / 2); await page.waitForTimeout(600);
    check('tap on the left side goes back', (await visible())[0].text === second[0].text);
    const shown = () => page.locator('#epubPlayer .bookOsd button').first().evaluate(b => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }, null, { timeout: 500 }).catch(() => false);
    for (const [name, x, y] of [['top right', 0.92, 0.12], ['top left', 0.08, 0.12], ['bottom right', 0.92, 0.88]]) {
      await page.waitForTimeout(2600); const hidden = !await shown();
      await page.touchscreen.tap(width * x, height * y); await page.waitForTimeout(600);
      check(`tap at the ${name} shows the controls`, hidden && await shown() && (await visible())[0].text === second[0].text);
    }
    await page.waitForTimeout(2600);
  } else {
    await page.mouse.move(600, 400); await page.mouse.wheel(0, 120); await settle();
    check('mouse wheel turns the page', (await visible())[0].text !== second[0].text);
    await page.waitForTimeout(300); await page.mouse.wheel(0, -120); await settle();
    check('and back', (await visible())[0].text === second[0].text);
  }

  // a larger font must keep the place
  const place = (await visible())[0].text;
  for (let i = 0; i < 6; i++) await page.keyboard.press('+');
  await settle(); await shot('large');
  check('larger font keeps the place', await sees(place.slice(0, 24)) && await frame().evaluate(() => parseFloat(getComputedStyle(document.querySelector('#content')).fontSize)) > 25);
  for (let i = 0; i < 6; i++) await page.keyboard.press('-');
  await settle(); check('and back again', (await visible())[0].text === place, (await visible())[0].text.slice(0, 30));

  const at = await percent(); await page.waitForTimeout(700);
  await page.keyboard.press('Escape'); await page.locator('#epubPlayer').waitFor({ state: 'detached' });
  await page.waitForTimeout(600); await open(JF_EPUB, false); await opened();
  check('goes on at the same page', (await visible())[0].text === place && await percent() === at, `${(await visible())[0]?.text.slice(0, 30)} ${await percent()} ${at}`);

  // table of contents and links
  await showControls(); await shot('controls'); await osd('Table of Contents').click();
  check('table of contents', (await page.locator('.epubPlayerContentsEntry').allTextContents()).join() === 'Eins,Zwei,Mitte,Schluss' && await page.locator('.epubPlayerContentsEntry.current').textContent() === 'Eins');
  await shot('contents'); await page.locator('.epubPlayerContentsEntry', { hasText: 'Mitte' }).click();
  check('opens a place inside of a chapter', await sees('Mitte'), JSON.stringify((await visible())[0]));

  await showControls(); await osd('Table of Contents').click(); await settle();
  check('current entry inside of a chapter', await page.locator('.epubPlayerContentsEntry.current').textContent() === 'Mitte'); await page.keyboard.press('Escape'); await settle();

  // search
  await page.keyboard.press('Control+f'); await page.locator('.pdfPlayerSearchInput').fill('leuchtturm');
  const result = () => page.locator('.pdfPlayerSearchResult').textContent();
  const waitResult = text => page.waitForFunction(t => document.querySelector('.pdfPlayerSearchResult').textContent === t, text, { timeout: 5000 }).then(() => true, () => false);
  check('search starts at the current place', await waitResult('2 / 2'), await result());
  const marks = () => frame().evaluate(() => { const v = document.querySelector('#view').getBoundingClientRect(); return [...document.querySelectorAll('.mark.selected')].map(m => m.getBoundingClientRect()).map(r => r.width > 20 && r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1); });
  await settle(); check('match is colored', (await marks()).length > 0 && (await marks()).every(Boolean)); await shot('search');
  await page.keyboard.press('Enter');
  check('next match in another chapter, soft hyphen ignored', await waitResult('1 / 2') && await sees('Leucht') && (await settle(), (await marks()).length > 0) && (await marks()).every(Boolean), await result());
  await page.locator('.pdfPlayerSearchInput').fill('suden');
  check('accents are ignored', await waitResult('1 / 2'), await result());
  await page.locator('.pdfPlayerSearchInput').fill('<b>.*'); check('no match', await waitResult('No matches'), await result());
  await page.keyboard.press('Escape'); await settle();
  check('Escape closes only the search', await page.locator('#epubPlayer').count() === 1 && (await marks()).length === 0 && await page.locator('.pdfPlayerSearch').isHidden());

  // speed reading
  await page.keyboard.press('ArrowRight'); await settle(); const speedStart = (await visible())[0].text;
  await showControls(); await osd('Speed reading').click(); await page.waitForTimeout(400);
  const word = () => page.locator('.pdfPlayerSpeedWord').textContent();
  const startWord = await word();
  check('speed reading starts on this page', speedStart.includes(startWord), `${startWord} | ${speedStart.slice(0, 60)}`); await shot('speed');
  for (let i = 0; i < 80; i++) await page.locator('.pdfPlayerSpeedForward').click();
  const lastWord = await word(); await page.locator('.pdfPlayerSpeedClose').click(); await page.waitForTimeout(500);
  check('the book follows to the last word', (await visible()).some(v => v.text.includes(lastWord)) && !(await visible()).some(v => v.text === speedStart), lastWord);

  // the hostile chapter
  await page.evaluate(() => { window.opened = []; window.open = (...a) => { window.opened.push(a); return null; }; });
  await page.keyboard.press('Control+f'); await page.locator('.pdfPlayerSearchInput').fill('falschem'); await waitResult('1 / 1'); await page.keyboard.press('Escape'); await settle();
  check('hostile chapter is readable', await sees('falschem Link') && await sees('Tarnung')); await shot('hostile');
  check('no code of the book ran', await page.evaluate(() => window.hacked === undefined));
  check('no foreign elements', await frame().evaluate(() => document.querySelectorAll('#content :is(script,iframe,svg,style,[style],[onclick],[onload],[href],[id])').length) === 0);
  const panel = page.locator('.epubPlayerLink'); const tabs = () => context.pages().length;
  await frame().evaluate(() => parent.postMessage({ type: 'external', url: 'https://example.org/ohne-klick' }, '*')); await page.waitForTimeout(500);
  check('a valid message without a click opens nothing, it only asks', tabs() === 1 && outside.length === 0 && await panel.isVisible() && await page.evaluate(() => window.opened.length) === 0);
  await page.keyboard.press('Escape'); check('Escape only closes the question', await panel.isHidden() && await page.locator('#epubPlayer').count() === 1);
  await page.frameLocator('#epubPlayer iframe').locator('.link', { hasText: 'echtem Link' }).click(); await settle(); await shot('link');
  check('a link shows its address first', tabs() === 1 && await page.locator('.epubPlayerLinkAddress').textContent() === 'https://example.org/seite');
  await page.locator('.epubPlayerLinkCancel').click(); check('cancel opens nothing', tabs() === 1 && await panel.isHidden());
  await page.frameLocator('#epubPlayer iframe').locator('.link', { hasText: 'echtem Link' }).click(); await settle();
  const [tab] = await Promise.all([context.waitForEvent('page'), page.locator('.epubPlayerLinkOpen').click()]); await tab.waitForLoadState();
  check('the click opens a new tab without reference', tab.url() === 'https://example.org/seite' && await tab.evaluate(() => window.opener === null && document.referrer === '') && await panel.isHidden());
  await tab.close(); await page.bringToFront(); outside.length = 0;

  // forged and outdated messages
  const before = { text: (await visible())[0].text, percent: await percent() };
  await page.evaluate(() => {
    for (const data of [{ type: 'external', url: 'https://example.org/forged' }, { type: 'edge', delta: 1, id: 1 }, { type: 'position', id: 1, start: 0, end: 0, length: 0, page: 0, pages: 1 }, { type: 'key', key: 'Escape', keyCode: 27 }, { type: 'link', path: 'O/c1.xhtml' }]) window.postMessage(data, '*');
    const other = document.createElement('iframe'); other.id = 'forger'; other.setAttribute('sandbox', 'allow-scripts');
    other.srcdoc = '<script>parent.postMessage({type:"key",key:"Escape",keyCode:27},"*");parent.postMessage({type:"external",url:"https://example.org/forged"},"*")<\/script>'; document.body.append(other);
  });
  await page.waitForTimeout(500); await page.evaluate(() => document.getElementById('forger').remove());
  check('messages of other windows are ignored', await page.locator('#epubPlayer').count() === 1 && (await visible())[0].text === before.text && await percent() === before.percent && await panel.isHidden() && tabs() === 1);
  await frame().evaluate(() => {
    const send = m => parent.postMessage(m, '*');
    for (const m of [null, 1, 'x', [], {}, { type: 'constructor' }, { type: '__proto__' }, { type: 'position', id: 1, start: 0, end: 0, length: 1, page: 0, pages: 1 }, { type: 'edge', id: 1, delta: 1 }, { type: 'edge', id: 1, delta: 1e9 },
      { type: 'external', url: 'javascript:top.hacked=8' }, { type: 'external', url: 'data:text/html,x' }, { type: 'external', url: { toString: 1 } }, { type: 'link', path: '../../secret', fragment: 'x' }, { type: 'link', path: { a: 1 } },
      { type: 'tap', x: 'NaN' }, { type: 'pinch', scale: Infinity }, { type: 'pinch', scale: -5e300 }, { type: 'pinch', scale: 'x' }, { type: 'key', key: {} }, { type: 'key' }]) send(m);
  });
  await page.waitForTimeout(500);
  const font = await frame().evaluate(() => parseFloat(getComputedStyle(document.querySelector('#content')).fontSize));
  check('outdated and invalid messages of the frame change nothing', (await page.evaluate(() => window.hacked === undefined && window.opened.length === 0)) && tabs() === 1 && await panel.isHidden() && font >= 8 && font < 60 && await sees(before.text.slice(0, 20)), `font ${font}`);
  await page.keyboard.press('0'); await settle();
  check('nothing was requested from the web', outside.length === 0, outside.join());

  // empty chapter is passed over, end of the book
  await page.keyboard.press('End'); check('end of the book', await sees('Ende') && await percent() === 1000, String(await percent()));
  await page.keyboard.press('ArrowRight'); await settle(); check('stays at the end', await sees('Ende'));
  await page.keyboard.press('ArrowLeft'); check('empty chapter is passed over', await sees('falschem Link'));
  await page.keyboard.press('Home'); await settle(); check('start of the book', await frame().evaluate(() => !!document.querySelector('img')) && await percent() === 0);

  // scrolling and colors
  await showControls(); await osd('Page by page').click(); await osd('Colors').click(); await settle();
  await page.keyboard.press('PageDown'); check('scrolling: next chapter', await sees('Eins'));
  await frame().evaluate(() => { document.querySelector('#view').scrollTop = 1500; }); await page.waitForTimeout(500);
  const scrolled = await percent(); check('scrolling moves the position', scrolled > 5 && await frame().evaluate(() => document.documentElement.dataset.theme) === 'sepia', String(scrolled)); await shot('scroll');
  const keep = (await visible())[1].text; await page.keyboard.press('+'); await page.keyboard.press('+'); await settle(); check('larger font keeps the place while scrolling', await sees(keep.slice(0, 24)));
  await frame().evaluate(() => { document.querySelector('#view').scrollTop = 1e6; }); await page.waitForTimeout(400);
  await page.frameLocator('#epubPlayer iframe').locator('button', { hasText: 'Next chapter' }).click(); check('button for the next chapter', await sees('Zwei'));
  await page.keyboard.press('0'); await showControls(); await osd('Continuous scrolling').click(); await osd('Colors').click(); await osd('Colors').click(); await settle();
  check('no errors', errors.length === 0, errors.join(' | '));

  await open(JF_RTL); await opened(); const rtl = (await visible())[0].text; await shot('rtl');
  await page.keyboard.press('ArrowLeft'); await settle(); const rtl2 = await visible();
  check('right to left: left key goes on', rtl2.length > 0 && rtl2[0].text !== rtl && await percent() > 0, rtl2[0]?.text);

  await open(JF_FIXED); await page.locator('#bookPlayer').waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  check('a book with a fixed layout opens in the built-in reader', await page.locator('#bookPlayer').count() === 1 && await page.locator('#epubPlayer').count() === 0);

  await page.keyboard.press('Escape'); await page.locator('#bookPlayer').waitFor({ state: 'detached' }).catch(() => {}); await page.waitForTimeout(500);
  check('and can be closed again', await page.locator('.dialogContainer').count() === 0 && page.url().includes(JF_FIXED), page.url().slice(-60));

  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
