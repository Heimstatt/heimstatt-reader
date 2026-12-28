// Tests the bookmarks of both readers against a running Jellyfin.
// JF_URL, JF_USER, JF_PW_FILE, JF_ITEM (PDF with 30 pages), JF_EPUB (item ids), SHOTS, DIST (see epub.cjs). Usage: node notes.cjs desktop|mobile
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_ITEM, JF_EPUB, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const check = (name, ok, info = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`); };

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  const errors = [], addresses = [];
  page.on('pageerror', e => { if (/HeimstattPdfReader|srcdoc/.test(e.stack || '')) errors.push(e.message); });
  page.on('console', m => { if (/\[Reader\]|PdfPlayer|EpubPlayer/.test(m.text())) errors.push(m.text()); });
  page.on('request', r => { if (/HeimstattReaderNotes/.test(r.url())) addresses.push(r.url()); });
  if (DIST) await page.route(/\/HeimstattPdfReader\//, route => {
    const file = path.join(DIST, new URL(route.request().url()).pathname.split('/HeimstattPdfReader/')[1]);
    return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' }) : route.continue();
  });

  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  // what another device of the same user does
  const api = (method, item, id = '', body, headers = {}) => page.evaluate(async ([m, i, n, b, h]) => {
    const r = await fetch(ApiClient.getUrl(`HeimstattReaderNotes/${i}${n && '/' + n}`), { method: m, body: b && JSON.stringify(b), headers: { ...h, Authorization: `MediaBrowser Token="${ApiClient.accessToken()}"` } });
    return { status: r.status, ...await r.json() };
  }, [method, item, id, body, headers]);
  const entries = async item => (await api('GET', item)).entries;
  const clear = async item => { for (const e of await entries(item)) await api('DELETE', item, e.id, undefined, { 'If-Match': `"${e.revision}"` }); };
  await clear(JF_ITEM); await clear(JF_EPUB);

  let root;
  const panel = () => page.locator(`${root} .readerBookmarks`);
  const toggle = () => panel().locator('.readerBookmarksToggle');
  const rows = () => panel().locator('.readerBookmark');
  const idle = () => page.waitForFunction(r => !document.querySelector(`${r} .readerBookmarksToggle`).disabled, root);
  const button = () => page.locator(`${root} .bookOsd button`).filter({ has: page.locator('.bookmark, .bookmark_border') });
  const listButton = () => page.locator(`${root} .bookOsd button`).filter({ has: page.locator('.toc, .apps') });
  const tab = name => page.locator(`${root} .readerTab[data-panel=${name}]:visible`);
  const other = () => page.locator(root === '#epubPlayer' ? '#epubPlayer .epubPlayerContents:not(.readerBookmarks)' : '#pdfPlayer .pdfPlayerThumbnails');
  const toast = () => page.locator(`${root} .readerToast`);
  // the ticks and the middle of the slider's handle, which is 16 pixels wide in Chromium and Firefox
  const ticks = () => page.evaluate(r => [...document.querySelectorAll(`${r} .readerTick:not(.highlight)`)].map(t => { const b = t.getBoundingClientRect(); return (b.left + b.right) / 2; }), root);
  const handle = () => page.evaluate(r => { const s = document.querySelector(`${r} .pdfPlayerSlider`), b = s.getBoundingClientRect(); return b.left + 8 + (s.value - s.min) / (s.max - s.min) * (b.width - 16); }, root);
  const icon = name => page.locator(`${root} .bookOsd button .${name}`).waitFor({ state: 'attached', timeout: 4000 }).then(() => true, () => false);
  const showControls = async () => {
    for (let i = 0; i < 4; i++) {
      if (await page.evaluate(r => document.querySelector(`${r} .bookOsdRow`).style.opacity !== '0', root)) return;
      if (mode === 'mobile') { const { width, height } = page.viewportSize(); await page.touchscreen.tap(width / 2, height / 2); } else await page.mouse.move(400 + 20 * i, 300 + i);
      await page.waitForTimeout(500);
    }
  };
  const openPanel = async () => { await showControls(); await listButton().click(); await other().waitFor(); await tab('bookmarks').click(); await panel().waitFor(); await idle(); };
  const open = async id => {
    root = id === JF_EPUB ? '#epubPlayer' : '#pdfPlayer';
    await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), id);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    if (id === JF_EPUB) await page.frameLocator('#epubPlayer iframe').locator('html:not(.loading)').waitFor(); else await page.locator('#pdfPlayer canvas').first().waitFor();
    await page.waitForTimeout(700);
  };
  const shot = name => page.screenshot({ path: `${SHOTS}/notes-${mode}-${name}.png` });

  // --- PDF
  const label = () => page.locator('#pdfPlayer .pdfPlayerPageLabel').textContent();
  await open(JF_ITEM);
  check('no bookmark at the start', await icon('bookmark_border'));
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400);
  const place = await label();
  await showControls(); await shot('pdf-controls');
  const fits = () => page.evaluate(r => [...document.querySelectorAll(`${r} .bookOsdRow`)].every(row => [...row.querySelectorAll('button')].every(b => { const x = b.getBoundingClientRect(); return x.left >= 0 && x.right <= innerWidth; })), root);
  check('all buttons fit on the screen', await fits());
  if (mode === 'mobile') {
    const size = page.viewportSize(); await page.setViewportSize({ width: 320, height: 568 }); await page.waitForTimeout(500); await showControls();
    check('also on a very small phone', await fits()); await shot('small'); await page.setViewportSize(size); await page.waitForTimeout(500);
  }
  await openPanel();
  check('the empty list says so', /No bookmarks (or highlights )?yet/.test(await panel().textContent()));
  await toggle().click(); await rows().first().waitFor(); await idle();
  check('a bookmark is set', await rows().count() === 1 && await icon('bookmark') && await toggle().textContent() === 'Remove the bookmark here');
  const saved = await entries(JF_ITEM);
  check('and stored on the server', saved.length === 1 && String(saved[0].page) === place.split(' ')[0], JSON.stringify([saved, place]));
  await page.keyboard.press('ArrowRight'); check('keys do not turn the page behind the list', await label() === place);
  await page.keyboard.press('Escape'); check('Escape closes the list, not the book', await panel().isHidden() && await page.locator('#pdfPlayer').count() === 1);
  await page.keyboard.press('End'); await page.waitForTimeout(500);
  check('another page has none', await icon('bookmark_border'));

  // the button in the controls works without the list
  const stored = async () => (await entries(root === '#epubPlayer' ? JF_EPUB : JF_ITEM)).length;
  const press = async () => { await showControls(); await button().click(); };
  await showControls();
  check('the bookmark is the last button on the right', await page.evaluate(r => { const all = [...document.querySelectorAll(`${r} .bookOsdRow:first-child button`)]; const last = all.pop(); return !!last.querySelector('.bookmark_border') && all.every(b => b.getBoundingClientRect().right <= last.getBoundingClientRect().left + 1); }, root));
  await press(); check('one tap sets a bookmark', await icon('bookmark') && await stored() === 2 && await panel().isHidden() && await button().getAttribute('title') === 'Remove the bookmark here');
  check('the button is blue then, like the tick', await page.evaluate(r => { const c = getComputedStyle(document.querySelector(`${r} .bookOsd .bookmark`)).color; return c === 'rgb(0, 164, 220)' && c === getComputedStyle(document.querySelector(`${r} .readerTick`)).backgroundColor; }, root));
  check('a tick shows it at the handle of the slider', (await ticks()).length === 2 && Math.abs((await ticks())[1] - await handle()) < 2, JSON.stringify([await ticks(), await handle()])); await showControls(); await shot('pdf-ticks');
  await press(); check('another tap removes it and its tick', await icon('bookmark_border') && await stored() === 1 && (await ticks()).length === 1);
  await showControls(); await listButton().click(); await other().waitFor(); await tab('bookmarks').click(); await panel().waitFor(); await tab('contents').click(); await other().waitFor();
  check('the tabs change between pages and bookmarks', await panel().isHidden() && await tab('contents').getAttribute('aria-current') === 'true');
  const behind = await label(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Escape');
  check('keys do not reach the book there either', await label() === behind && await other().isHidden() && await page.locator('#pdfPlayer').count() === 1);
  await page.route(/HeimstattReaderNotes/, r => r.abort()); await press();
  check('without a connection the tap says so', await toast().getByText('could not be saved').waitFor({ timeout: 4000 }).then(() => true, () => false) && await icon('bookmark_border')); await shot('pdf-toast');
  await page.unroute(/HeimstattReaderNotes/); check('the message goes away', await toast().waitFor({ state: 'hidden', timeout: 6000 }).then(() => true, () => false));
  // two taps at once on a slow connection are one, a tap before the list arrived does not remove anything
  await page.route(/HeimstattReaderNotes/, async r => { await new Promise(f => setTimeout(f, 1200)); await r.continue().catch(() => {}); });
  await showControls(); await button().dblclick(); await page.waitForTimeout(2800); check('two quick taps set one bookmark', await stored() === 2 && await icon('bookmark'));
  // the list is held back until the tap
  await page.unroute(/HeimstattReaderNotes/); let release; const tapped = new Promise(f => { release = f; });
  await page.route(/HeimstattReaderNotes/, async r => { if (r.request().method() === 'GET') await tapped; await r.continue().catch(() => {}); });
  await open(JF_ITEM); await page.keyboard.press('End'); await showControls(); const early = await icon('bookmark_border'); await button().click(); await page.waitForTimeout(300); release(); await page.waitForTimeout(1200);
  check('the list was not there yet', early);
  check('a tap before the list has arrived does not remove a bookmark', await stored() === 2 && await icon('bookmark'), await stored());
  await page.unroute(/HeimstattReaderNotes/); await page.waitForTimeout(300); await press(); await icon('bookmark_border'); errors.length = 0;

  // another device adds text that must not become HTML, and a page this book does not have
  const evil = '<img src=x onerror="window.hacked=1"><b>fett</b>';
  await api('PUT', JF_ITEM, '11111111-1111-4111-8111-111111111111', { type: 'bookmark', page: 2, quote: evil }, { 'If-None-Match': '*' });
  await api('PUT', JF_ITEM, '22222222-2222-4222-8222-222222222222', { type: 'bookmark', page: 999 }, { 'If-None-Match': '*' });
  await openPanel(); await page.waitForFunction(r => document.querySelectorAll(`${r} .readerBookmark`).length === 3, root);
  check('bookmarks of another device appear in order', (await rows().locator('.readerBookmarkOpen > div:first-child').allTextContents()).join() === `Page 2,Page ${saved[0].page},Page 999`, await rows().allTextContents());
  check('text is shown as text', await rows().first().locator('.readerBookmarkQuote').textContent() === evil && await panel().locator('img, b').count() === 0 && !await page.evaluate(() => window.hacked));
  await shot('pdf-list');
  await rows().nth(2).locator('.readerBookmarkOpen').click();
  check('a page that does not exist is named and kept', await panel().getByText('This place was not found in the book').waitFor().then(() => true, () => false) && await rows().count() === 3);
  await rows().nth(1).locator('.readerBookmarkOpen').click(); await page.waitForTimeout(500);
  check('a tap on a bookmark goes there', await panel().isHidden() && await label() === place && await icon('bookmark'), await label());

  // conflict: another device changes the entry while the list is open
  await openPanel();
  const second = (await entries(JF_ITEM)).find(e => e.page === 2);
  await api('PUT', JF_ITEM, second.id, { type: 'bookmark', page: 5 }, { 'If-Match': `"${second.revision}"` });
  await rows().first().locator('.readerBookmarkRemove').click(); await idle();
  check('an entry changed elsewhere is not deleted unseen', /another device/.test(await panel().textContent()) && (await entries(JF_ITEM)).some(e => e.page === 5) && await rows().count() === 3, await panel().textContent());
  // no connection
  await page.route(/HeimstattReaderNotes/, r => r.abort());
  await rows().first().locator('.readerBookmarkRemove').click(); await idle();
  check('without a connection it says so and keeps the list', /could not be saved/.test(await panel().textContent()) && await rows().count() === 3);
  await page.unroute(/HeimstattReaderNotes/); await page.route(/HeimstattReaderNotes/, r => r.request().method() === 'PUT' ? r.fulfill({ status: 413, json: { error: 'book-full' } }) : r.continue());
  await page.keyboard.press('Escape'); await page.keyboard.press('Home'); await page.waitForTimeout(400); await openPanel(); await toggle().click(); await idle();
  check('a full book is named', /no space/.test(await panel().textContent())); await page.unroute(/HeimstattReaderNotes/);
  while (await rows().count()) { const n = await rows().count(); await rows().first().locator('.readerBookmarkRemove').click(); await page.waitForFunction(([r, c]) => document.querySelectorAll(`${r} .readerBookmark`).length < c, [root, n]); await idle(); }
  check('all can be removed', (await entries(JF_ITEM)).length === 0);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForTimeout(600);
  check('the book closes', await page.locator('#pdfPlayer').count() === 0);

  // the notes cannot be loaded: the book still opens, nothing is offered that would hide the error
  await page.route(/HeimstattReaderNotes/, r => r.fulfill({ status: 500, json: { error: 'damaged' } }));
  errors.length = 0; await open(JF_ITEM); await openPanel();
  check('damaged notes do not look like an empty list', /could not be loaded/.test(await panel().textContent()) && !/No bookmarks (or highlights )?yet/.test(await panel().textContent()) && await toggle().textContent() === 'Try again');
  await page.unroute(/HeimstattReaderNotes/); await toggle().click(); await idle();
  check('trying again works', await toggle().textContent() === 'Set a bookmark here');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForTimeout(600); errors.length = 0;

  // --- EPUB
  const frame = () => page.frames().find(f => f !== page.mainFrame() && !f.isDetached() && f.parentFrame() === page.mainFrame());
  const first = () => frame().evaluate(() => { const box = document.querySelector('#view').getBoundingClientRect(); return [...document.querySelectorAll('#content p')].find(p => [...p.getClientRects()].some(r => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1))?.textContent.slice(0, 40); });
  await open(JF_EPUB);
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400); }
  // fonts differ between browsers, a chapter may just have started here
  if (/Absatz 1\./.test(await first())) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400); }
  const text = await first(); await openPanel(); await toggle().click(); await rows().first().waitFor(); await idle(); await shot('epub-list');
  const [mark] = await entries(JF_EPUB);
  check('EPUB: a bookmark knows chapter, place and text', mark.chapter > 0 && mark.offset > 0 && mark.quote.length > 20 && mark.quote.length <= 120, JSON.stringify(mark));
  await page.keyboard.press('Escape'); await showControls();
  check('EPUB: the tick is at the handle of the slider', (await ticks()).length === 1 && Math.abs((await ticks())[0] - await handle()) < 3, JSON.stringify([await ticks(), await handle()])); await shot('epub-ticks');
  await press(); check('EPUB: a tap removes it', await icon('bookmark_border') && await stored() === 0 && !(await ticks()).length);
  await press(); check('EPUB: a tap sets it again at the same place', await icon('bookmark') && (await entries(JF_EPUB))[0]?.offset === mark.offset); Object.assign(mark, (await entries(JF_EPUB))[0]);
  await showControls(); await listButton().click(); await other().waitFor(); await tab('bookmarks').click(); await panel().waitFor(); await tab('contents').click(); await other().waitFor(); check('EPUB: the tabs change the list', await panel().isHidden());
  await page.keyboard.press('Escape'); await page.keyboard.press('Home'); await page.waitForTimeout(600);
  check('EPUB: not on the first page', await icon('bookmark_border'));
  await openPanel(); await rows().first().locator('.readerBookmarkOpen').click(); await page.waitForTimeout(800);
  check('EPUB: a tap goes back to the same text', await first() === text && await icon('bookmark'), `${text} | ${await first()}`);
  await showControls(); await page.locator('#epubPlayer button[title="Larger"]').click(); await page.locator('#epubPlayer button[title="Larger"]').click(); await page.waitForTimeout(600);
  await page.keyboard.press('Home'); await page.waitForTimeout(600); await openPanel(); await rows().first().locator('.readerBookmarkOpen').click(); await page.waitForTimeout(800);
  check('EPUB: also with another font size', await icon('bookmark') && await frame().evaluate(q => document.querySelector('#content').textContent.replace(/\s+/g, '').includes(q.replace(/\s+/g, '').slice(0, 40)), mark.quote));
  await showControls(); await page.locator('#epubPlayer button[title="Smaller"]').click(); await page.locator('#epubPlayer button[title="Smaller"]').click();
  await api('PUT', JF_EPUB, mark.id, { type: 'bookmark', chapter: mark.chapter, offset: mark.offset, quote: 'Dieser Text steht nicht im Buch' }, { 'If-Match': `"${mark.revision}"` });
  await openPanel(); await page.locator('#epubPlayer .readerBookmark').getByText('Dieser Text').waitFor(); await rows().first().locator('.readerBookmarkOpen').click();
  check('EPUB: another edition is noticed, the entry stays', await panel().getByText('This place was not found in the book').waitFor().then(() => true, () => false) && (await entries(JF_EPUB)).length === 1);
  await page.keyboard.press('Escape'); await clear(JF_EPUB);
  // the list arrives after the tap, a bookmark at another place of the same page is already there (HEIMS-261)
  for (const turn of [false, true]) {
    await open(JF_EPUB); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700); await press(); check('EPUB: the bookmark for the next check is saved', await icon('bookmark')); const [seen] = await entries(JF_EPUB);
    await api('PUT', JF_EPUB, seen.id, { type: 'bookmark', chapter: seen.chapter, offset: seen.offset + 20 }, { 'If-Match': `"${seen.revision}"` });
    let go; const held = new Promise(f => { go = f; });
    await page.route(/HeimstattReaderNotes/, async r => { if (r.request().method() === 'GET') await held; await r.continue().catch(() => {}); });
    await open(JF_EPUB); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700); await showControls(); const hidden = await icon('bookmark_border'); await button().click();
    if (turn) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400); }
    go(); await page.waitForTimeout(1200); const left = await entries(JF_EPUB);
    check(`EPUB: a tap before the list has arrived sets no second bookmark on the page${turn ? ', also if it is turned at once' : ''}`, hidden && left.length === 1 && left[0].offset === seen.offset + 20 && (turn || await icon('bookmark')), JSON.stringify([hidden, left]));
    await page.unroute(/HeimstattReaderNotes/); await clear(JF_EPUB);
  }

  check('no token and no text in addresses', addresses.length > 0 && addresses.every(u => /HeimstattReaderNotes\/[0-9a-f-]+(\/[0-9a-f-]+)?$/.test(u)), addresses.find(u => /\?/.test(u)));
  check('no errors', errors.length === 0, errors.join(' | '));
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
