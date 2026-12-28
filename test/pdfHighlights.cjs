// Tests selecting and highlighting text in the PDF reader against a running Jellyfin.
// Not covered: holding a finger on a word, the emulation of a phone does not select text then.
// JF_URL, JF_USER, JF_PW_FILE, JF_HIGHLIGHTS (from make_highlight_pdf.cjs), JF_SCAN (PDF without text), SHOTS, DIST (see epub.cjs). Usage: node pdfHighlights.cjs desktop|mobile
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs');
const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_HIGHLIGHTS: BOOK, JF_SCAN, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const isMobile = mode === 'mobile';
const results = [];
const check = (name, ok, info = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`); };
const strip = text => text.replace(/\s+/g, '');

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(isMobile ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => { if (/HeimstattPdfReader/.test(e.stack || '')) errors.push(e.message); });
  page.on('console', m => { if (/\[Reader\]|PdfPlayer/.test(m.text())) errors.push(m.text()); });
  if (DIST) await page.route(/\/HeimstattPdfReader\//, route => {
    const file = path.join(DIST, new URL(route.request().url()).pathname.split('/HeimstattPdfReader/')[1]);
    return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' }) : route.continue();
  });
  await page.goto(`${J}/web/#/login`);
  await page.locator('#txtManualName').waitFor({ state: 'attached' }); await page.waitForTimeout(800);
  if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
  await page.fill('#txtManualName', USER); await page.fill('#txtManualPassword', PW);
  await page.locator('.manualLoginForm button[type=submit]').click(); await page.waitForURL(/#\/home/);

  const api = (method, id = '', body, headers = {}) => page.evaluate(async ([m, i, n, b, h]) => {
    const r = await fetch(ApiClient.getUrl(`HeimstattReaderNotes/${i}${n && '/' + n}`), { method: m, body: b && JSON.stringify(b), headers: { ...h, Authorization: `MediaBrowser Token="${ApiClient.accessToken()}"` } });
    return { status: r.status, ...await r.json() };
  }, [method, BOOK, id, body, headers]);
  const entries = async () => (await api('GET')).entries;
  const clear = async () => { for (const e of await entries()) await api('DELETE', e.id, undefined, { 'If-Match': `"${e.revision}"` }); };
  const put = (id, body) => api('PUT', id, body, { 'If-None-Match': '*' });
  await clear();

  const text = page.locator('#pdfPlayer .textLayer:not([hidden]) span').first();
  const open = async (id = BOOK) => {
    await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), id);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${id}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    await page.locator('#pdfPlayer canvas').first().waitFor(); await page.waitForTimeout(900);
    await page.keyboard.press('0'); await page.keyboard.press('Home'); await page.waitForTimeout(700);
  };
  const bar = page.locator('#pdfPlayer .readerSelection');
  const action = bar.locator('.readerSelectionAction');
  const opened = () => bar.waitFor({ timeout: 3000 }).then(() => true, () => false);
  const closed = () => bar.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false);
  const selected = () => page.evaluate(() => getSelection().toString());
  const areas = () => page.evaluate(() => [...document.querySelectorAll('#pdfPlayer .readerMarks div')].map(e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height, page: +e.closest('.page').dataset.pageNumber }; }));
  const marker = () => page.evaluate(() => [...document.querySelectorAll('#pdfPlayer .readerTick.highlight')].map(t => { const b = t.getBoundingClientRect(), s = document.querySelector('#pdfPlayer .pdfPlayerSlider'), l = s.getBoundingClientRect(); return { color: getComputedStyle(t).backgroundColor, below: b.top > l.top + l.height / 2 && b.bottom <= innerHeight, off: Math.abs((b.left + b.right) / 2 - (l.left + 8 + (s.value - s.min) / (s.max - s.min) * (l.width - 16))) }; }));
  const colored = n => page.waitForFunction(c => (document.querySelectorAll('#pdfPlayer .readerMarks div').length > 0) === c, n, { timeout: 4000 }).then(() => true, () => false);
  const shown = () => page.evaluate(() => [...document.querySelectorAll('#pdfPlayer .page')].filter(p => { const r = p.getBoundingClientRect(); return r.bottom > 5 && r.top < innerHeight - 5; }).map(p => p.dataset.pageNumber).join());
  const shot = name => page.screenshot({ path: `${SHOTS}/pdfHighlights-${mode}-${name}.png` });
  const spans = () => page.evaluate(() => [...document.querySelectorAll('#pdfPlayer .textLayer:not([hidden]) span')].filter(s => s.textContent.trim().length > 4).map(s => { const r = s.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, width: r.width, height: r.height, text: s.textContent, page: +s.closest('.page').dataset.pageNumber }; }).filter(r => r.y > 0 && r.y < innerHeight && r.width > 30 && r.x >= 0));
  // the part of a line that is dragged over, Playwright cannot long press like a finger
  const select = async (index = 0) => {
    const at = (await spans())[index];
    const x = at.x + at.width * 0.15, x2 = at.x + at.width * 0.8;
    if (isMobile) await page.evaluate(([a, b, y]) => { const r = document.caretRangeFromPoint(a, y), t = document.caretRangeFromPoint(b, y); getSelection().setBaseAndExtent(r.startContainer, r.startOffset, t.startContainer, t.startOffset); }, [x, x2, at.y]);
    else { await page.mouse.move(x, at.y); await page.mouse.down(); await page.mouse.move((x + x2) / 2, at.y, { steps: 4 }); await page.mouse.move(x2, at.y, { steps: 4 }); await page.mouse.up(); }
    return at;
  };
  const tap = (x, y) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const size = page.viewportSize();
  // touches like a finger, with real events of the browser
  const cdp = isMobile ? await context.newCDPSession(page) : null;
  const swipe = async (x, x2, y) => {
    const send = (type, px) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y }] });
    await send('touchStart', x); for (let i = 1; i <= 5; i++) await send('touchMove', x + (x2 - x) * i / 5); await send('touchEnd'); await page.waitForTimeout(700);
  };

  await open(); await text.waitFor({ state: 'attached' });
  const first = await shown();
  // the bar opens a moment after the text was selected, the page may be turned before that. The book is opened again
  // each time and has no highlights yet: once the text of a page was read, the bar opens at once and the test finds nothing.
  for (const [name, wait, keys] of [['at once', 0, ['ArrowRight']], ['after 100 ms', 100, ['ArrowRight']], ['after 190 ms', 190, ['ArrowRight']], ['after 220 ms', 220, ['ArrowRight']], ['there and back', 0, ['ArrowRight', 'ArrowLeft']]]) {
    await open(); await select(1); await page.waitForTimeout(wait);
    for (const key of keys) await page.keyboard.press(key);
    await page.waitForTimeout(900);
    const stale = await bar.isVisible(); if (stale && await action.isVisible()) { await action.click(); await page.waitForTimeout(400); }
    check(`turning the page ${name} leaves nothing to save`, !stale && await selected() === '' && (await shown() !== first) === (keys.length === 1) && !(await entries()).length, JSON.stringify([stale, await selected(), await shown(), await entries()]));
  }
  await open();
  await select();
  check('selecting text offers to highlight it', await opened() && await action.textContent() === 'Highlight', await selected());
  check('and does not turn the page', await shown() === first);
  const picked = await selected(); await shot('selected');
  check('nothing is saved without a click', !(await entries()).length);
  await tap(...Object.values(await action.evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })));
  check('the bar closes', await closed()); await page.waitForTimeout(300);
  const [entry] = await entries();
  check('the highlight is stored with page and text', entry?.type === 'highlight' && entry.page >= 1 && entry.chapter == null && picked.length > 2 && strip(entry.quote) === strip(picked) && entry.end > entry.offset, JSON.stringify([entry, picked]));
  check('it is colored and nothing is selected any more', await colored(true) && await selected() === '');
  check('a yellow tick below the slider shows it at the handle', (await marker()).length === 1 && (await marker()).every(t => t.color === 'rgb(234, 255, 0)' && t.below && t.off < 3), JSON.stringify(await marker()));
  await shot('highlighted');

  // the color is on the words
  const covers = async () => {
    // a zoomed page is larger than the window
    await page.evaluate(() => document.querySelector('#pdfPlayer .readerMarks div')?.scrollIntoView({ block: 'center', inline: 'center' })); await page.waitForTimeout(100);
    const [a] = await areas(); if (!a) return 'no area';
    const word = await page.evaluate(([x, x2, y]) => { const at = p => (document.caretRangeFromPoint ? document.caretRangeFromPoint(p, y) : (c => { const r = document.createRange(); r.setStart(c.offsetNode, c.offset); return r; })(document.caretPositionFromPoint(p, y))); const s = at(x), e = at(x2), r = document.createRange(); r.setStart(s.startContainer, s.startOffset); r.setEnd(e.startContainer, e.startOffset); return r.toString(); }, [a.x - a.width / 2 + 1, a.x + a.width / 2 - 1, a.y]);
    const q = strip(entry.quote), w = strip(word); return w.length >= q.length - 4 && q.includes(w.slice(1, -1)) ? '' : `${w} / ${q}`;
  };
  check('the color is on the stored text', !await covers(), await covers());
  const [area] = await areas();
  await tap(area.x, area.y); check('a tap on it offers to remove it', await opened() && await action.textContent() === 'Remove highlight');
  const side = { x: size.width * 0.96, y: size.height / 2 };
  await tap(side.x, side.y); check('the next tap only closes the bar', await closed() && await shown() === first);
  await page.waitForTimeout(400); await select(1); await opened(); await tap(side.x, side.y); await page.waitForTimeout(500);
  check('a tap ends a selection without turning the page', await closed() && await selected() === '' && await shown() === first);
  await select(1); await opened(); await page.keyboard.press('Escape');
  check('Escape ends it too, the book stays open', await closed() && await selected() === '' && await page.locator('#pdfPlayer').count() === 1);
  await select(1); await opened(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700);
  check('turning the page ends it', await bar.isHidden() && await selected() === '' && await shown() !== first);
  check('the next page has no color', !(await areas()).some(a => a.page === entry.page));
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(500); check('back on the page it is colored', await colored(true) && !await covers(), await covers());

  // reading goes on as before
  await tap(side.x, side.y); await page.waitForTimeout(700); check('a tap at the side still turns the page', await shown() !== first);
  await page.keyboard.press('Home'); await page.waitForTimeout(600);
  const line = (await spans())[1]; const middle = { x: size.width / 2, y: line.y };
  if (isMobile) { await page.touchscreen.tap(middle.x, middle.y); await page.touchscreen.tap(middle.x, middle.y); } else await page.mouse.dblclick(line.x + line.width / 2, line.y);
  await page.waitForTimeout(1500); const zoomed = await areas();
  check('a double tap on text zooms and selects nothing', zoomed.length && zoomed[0].width > area.width * 1.3 && await selected() === '' && await bar.isHidden(), JSON.stringify([zoomed, area]));
  const inView = await covers(); await shot('zoomed');
  check('zoomed, the color is still on the text', !inView, inView);
  if (!isMobile) {
    const scroll = () => page.evaluate(() => { const c = document.querySelector('#pdfPlayer .pdfPlayerContainer'); return [c.scrollLeft, c.scrollTop].join(); });
    const free = await page.evaluate(() => { for (let y = 200; y < 700; y += 5) for (let x = 300; x < 900; x += 20) { const e = document.elementFromPoint(x, y); if (e?.closest('.page') && !e.closest('.textLayer') && !document.elementFromPoint(x, y - 1).closest('.textLayer')) return { x, y }; } return null; });
    const was = await scroll();
    if (free) { await page.mouse.move(free.x, free.y); await page.mouse.down(); await page.mouse.move(free.x - 60, free.y - 60, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(300); }
    check('dragging beside the text still moves the page', free && await scroll() !== was && await selected() === '', JSON.stringify(free));
    const still = await scroll(); const n = (await spans()).findIndex(s => s.x > 50 && s.x + s.width < 1150 && s.y > 100 && s.y < 600);
    if (n >= 0) { await select(n); check('dragging on text selects and does not move it', await opened() && await scroll() === still); await page.keyboard.press('Escape'); await closed(); }
  }
  await page.keyboard.press('0'); await page.waitForTimeout(1200);
  check('fitted again, the color is on the text', !await covers(), await covers());

  if (isMobile) {
    await select(1); await opened(); await swipe(300, 60, size.height * 0.6);
    check('swiping does not turn the page while text is selected', await shown() === first);
    await page.keyboard.press('Escape'); await closed(); await swipe(300, 60, size.height * 0.6);
    check('without a selection it does', await shown() !== first); await page.keyboard.press('Home'); await page.waitForTimeout(500);
  }

  // search and highlight together: the search rebuilds the elements of the text
  const word = entry.quote.split(/\s+/).sort((a, b) => b.length - a.length)[0];
  await page.keyboard.press('Control+f'); await page.locator('#pdfPlayer .pdfPlayerSearchInput').fill(word); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
  check('found words are colored beside it', await page.locator('#pdfPlayer .textLayer .highlight').count() > 0 && (await areas()).length > 0);
  await page.evaluate(() => document.activeElement.blur());
  const hit = await page.evaluate(() => { const e = document.querySelector('#pdfPlayer .textLayer .highlight.selected') || document.querySelector('#pdfPlayer .textLayer .highlight'); const r = e.getBoundingClientRect(); const s = document.createRange(); s.selectNodeContents(e); getSelection().removeAllRanges(); getSelection().addRange(s); return { x: r.left, text: e.textContent }; });
  await opened(); await action.click(); await closed(); await page.waitForTimeout(400);
  check('a found word can be highlighted', (await entries()).some(e => e.id !== entry.id && strip(e.quote) === strip(hit.text)), JSON.stringify([hit, await entries()]));
  for (const e of await entries()) if (e.id !== entry.id) await api('DELETE', e.id, undefined, { 'If-Match': `"${e.revision}"` });

  // after opening the book again, with entries of another device
  const own = { type: 'highlight', page: entry.page, offset: entry.offset, end: entry.end, quote: entry.quote };
  await put('11111111-1111-4111-8111-111111111111', { ...own, offset: own.offset + 3, end: own.end + 3 });
  await put('22222222-2222-4222-8222-222222222222', { ...own, offset: 0, end: 9, quote: 'Dieser Text steht nicht im Buch' });
  await put('33333333-3333-4333-8333-333333333333', { ...own, page: 9999 });
  await open(); check('it is still there after opening the book again', await colored(true));
  const found = await areas(); check('a moved one is found by its text, an unknown one is not colored', found.length === 2 && Math.abs(found[0].x - found[1].x) < 2, JSON.stringify(found));

  // the list, and a note
  const controls = async () => { for (let i = 0; i < 4 && await page.evaluate(() => document.querySelector('#pdfPlayer .bookOsdRow').style.opacity === '0'); i++) { if (isMobile) await page.touchscreen.tap(size.width / 2, size.height * 0.1); else await page.mouse.move(500 + 20 * i, 420 + i); await page.waitForTimeout(500); } };
  const list = page.locator('#pdfPlayer .readerBookmarks');
  // the controls hide again after a while, also between looking at them and the click
  const openList = async () => { for (let i = 0; i < 3 && !await list.isVisible(); i++) { if (!isMobile) await page.mouse.move(450 + 30 * i, 400); await controls(); await page.locator('#pdfPlayer .bookOsd button').filter({ has: page.locator('.apps') }).click({ timeout: 2500 }).then(() => page.locator('#pdfPlayer .readerTab[data-panel=bookmarks]:visible').click({ timeout: 1500 })).then(() => list.waitFor({ timeout: 1500 })).catch(() => {}); } await list.waitFor(); await page.waitForTimeout(400); };
  await openList(); await shot('list');
  check('the list shows the highlights with page and text', await list.locator('.readerBookmark.highlight').count() === 4 && /Page|Seite/.test(await list.textContent()), await list.textContent());
  await list.locator('.readerBookmarkOpen').filter({ hasText: 'Dieser Text' }).click(); await page.waitForTimeout(600);
  check('a text that is gone is named', await list.isVisible() && /not found|no longer|missing|does not/i.test(await list.textContent()), await list.textContent());
  await page.keyboard.press('Escape');
  for (const e of await entries()) if (e.id !== entry.id) await api('DELETE', e.id, undefined, { 'If-Match': `"${e.revision}"` });
  await open(); await colored(true); await page.keyboard.press('End'); await page.waitForTimeout(700);
  await openList(); await list.locator('.readerBookmarkOpen').first().click(); await page.waitForTimeout(800);
  check('an entry of the list opens its page', await list.isHidden() && await shown() === first && await colored(true), await shown());
  const [mark] = await areas(); await tap(mark.x, mark.y); await opened(); await bar.locator('.readerSelectionNote').click();
  const note = page.locator('#pdfPlayer .readerNote'); await note.waitFor(); await page.keyboard.type('Notiz 0 j l'); await page.waitForTimeout(300); await shot('note');
  check('keys in the note do not reach the reader', await shown() === first && await note.locator('textarea').inputValue() === 'Notiz 0 j l');
  await note.locator('.readerNoteSave').click(); await note.waitFor({ state: 'hidden' });
  check('the note is stored with the highlight', (await entries()).some(e => e.id === entry.id && e.text === 'Notiz 0 j l' && e.page === entry.page && e.offset === entry.offset), JSON.stringify(await entries()));
  await page.waitForTimeout(300); const [noted] = await areas(); await tap(noted.x, noted.y); await opened(); check('a tap shows the note', /Notiz 0 j l/.test(await bar.textContent()));
  await action.click(); check('removing it asks once more', await bar.isVisible() && (await entries()).length === 1); await page.waitForTimeout(600); await action.click(); await closed(); await page.waitForTimeout(400);
  check('removed on the page and on the server', !(await areas()).length && !(await entries()).length);
  await select(1); await opened(); await bar.locator('.readerSelectionNote').click(); await note.waitFor(); await page.keyboard.type('neu'); await note.locator('.readerNoteSave').click(); await note.waitFor({ state: 'hidden' }); await page.waitForTimeout(500);
  check('a note on selected text creates the highlight', (await entries()).length === 1 && (await entries())[0].text === 'neu' && await colored(true) && await bar.isHidden());
  await clear();

  // no connection, then a full book
  await open(); const unexpected = errors.splice(0);
  await page.route(/HeimstattReaderNotes/, r => r.abort()); await select(1); await opened(); await action.click(); await page.waitForTimeout(500);
  check('without a connection it says so', /could not be saved/.test(await bar.textContent()), await bar.textContent()); await page.keyboard.press('Escape');
  await page.unroute(/HeimstattReaderNotes/); await page.route(/HeimstattReaderNotes/, r => (r.request().method() === 'PUT' ? r.fulfill({ status: 413, json: { error: 'book-full' } }) : r.continue()));
  await closed(); await select(1); await opened(); await action.click(); await page.waitForTimeout(500); check('a full book is named', /no space for more highlights/.test(await bar.textContent()), await bar.textContent());
  await page.unroute(/HeimstattReaderNotes/); await page.keyboard.press('Escape'); await closed();
  check('only these two errors were reported', errors.length === 2 && errors.every(e => e.startsWith('[Reader] highlights:')), errors.join(' | ')); errors.length = 0;

  // scrolling: a selection over two pages
  await controls(); await page.locator('#pdfPlayer .bookOsd button').filter({ has: page.locator('.view_day, .auto_stories') }).first().click(); await page.waitForTimeout(1500);
  await page.evaluate(() => { const p = document.querySelector('#pdfPlayer .page[data-page-number="2"]'); document.querySelector('#pdfPlayer .pdfPlayerContainer').scrollTop = p.offsetTop - 300; }); await page.waitForTimeout(1500);
  const across = await page.evaluate(() => { const layers = [1, 2].map(n => [...document.querySelectorAll(`#pdfPlayer .page[data-page-number="${n}"] .textLayer span`)].filter(s => s.textContent.trim())); if (!layers[0].length || !layers[1].length) return false; const r = document.createRange(); r.setStart(layers[0].at(-1).firstChild, 0); r.setEnd(layers[1][0].firstChild, 2); getSelection().removeAllRanges(); getSelection().addRange(r); return true; });
  check('a highlight over two pages is refused with a reason', across && await opened() && /two pages/.test(await bar.textContent()) && await action.isHidden(), `${across} ${await bar.textContent()}`); await shot('two-pages');
  await page.keyboard.press('Escape'); await closed();
  const inScroll = (await spans()).findIndex(s => s.page === 2 && s.y > 80 && s.y < size.height - 200);
  if (inScroll >= 0) { await select(inScroll); await opened(); await action.click(); await closed(); check('highlighting works while scrolling', await colored(true) && (await areas()).every(a => a.page === 2)); }
  await controls(); await page.locator('#pdfPlayer .bookOsd button').filter({ has: page.locator('.view_day, .auto_stories') }).first().click(); await page.waitForTimeout(600);
  await clear();

  // a scanned document
  await open(JF_SCAN); const scan = await shown();
  if (!isMobile) { await page.mouse.move(500, 300); await page.mouse.down(); await page.mouse.move(700, 400, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(500); }
  check('a scanned page offers nothing', await bar.isHidden() && await selected() === '' && await shown() === scan);

  check('no errors', errors.length + unexpected.length === 0, [...unexpected, ...errors].join(' | '));
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
