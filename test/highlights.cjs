// Tests selecting and highlighting text in the EPUB reader against a running Jellyfin.
// JF_URL, JF_USER, JF_PW_FILE, JF_EPUB (item id), SHOTS, DIST (see epub.cjs). Usage: node highlights.cjs desktop|mobile
const { devices, [process.env.BROWSER || 'chromium']: browserType } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs'); const path = require('path');
const { JF_URL: J, JF_USER: USER, JF_EPUB: BOOK, SHOTS = '.', DIST } = process.env;
const PW = fs.readFileSync(process.env.JF_PW_FILE, 'utf8').trim();
const mode = process.argv[2] || 'desktop';
const results = [];
const check = (name, ok, info = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`); };
const strip = text => text.replace(/\s+/g, '');

(async () => {
  const browser = await browserType.launch();
  const context = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1200, height: 800 } });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  if (DIST) await page.route(/\/HeimstattPdfReader\//, route => {
    const file = path.join(DIST, new URL(route.request().url()).pathname.split('/HeimstattPdfReader/')[1]);
    return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' }) : route.continue();
  });
  const errors = [];
  // runs before the script of the frame: while window.held is a list, new marks wait there
  await page.addInitScript(() => window.addEventListener('message', e => { if (window.held && e.data?.type === 'marks') { window.held.push(e.data); e.stopImmediatePropagation(); } }, true));
  page.on('pageerror', e => { if (/HeimstattPdfReader|srcdoc/.test(e.stack || '')) errors.push(e.message); });
  page.on('console', m => { if (/\[Reader\]|EpubPlayer/.test(m.text())) errors.push(m.text()); });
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
  await clear();

  const frame = () => page.frames().find(f => f !== page.mainFrame() && !f.isDetached() && f.parentFrame() === page.mainFrame());
  const open = async pages => {
    await page.evaluate(i => ApiClient.markUnplayed(ApiClient.getCurrentUserId(), i), BOOK);
    await page.goto(`${J}/web/?t=${Date.now()}#/details?id=${BOOK}`);
    await page.locator('.page:not(.hide) .btnPlay:not(.hide)').first().click();
    await page.frameLocator('#epubPlayer iframe').locator('html:not(.loading)').waitFor(); await page.waitForTimeout(700);
    // the pages have to be the same every time
    await page.keyboard.press('0'); await page.waitForTimeout(400);
    // the reader left before may have stored its position after it was reset
    await page.keyboard.press('Home'); await page.waitForTimeout(800);
    // a key pressed while a chapter is loading does nothing
    const where = () => frame().evaluate(() => document.querySelector('#content').style.transform + document.querySelector('#content').textContent.slice(0, 20));
    for (let i = 0; i < pages; i++) {
      const last = await where(); await page.keyboard.press('ArrowRight');
      for (let n = 0; n < 30 && await where() === last; n++) await page.waitForTimeout(100);
      await page.waitForTimeout(300);
    }
  };
  const bar = page.locator('#epubPlayer .readerSelection');
  const action = bar.locator('.readerSelectionAction');
  const opened = () => bar.waitFor({ timeout: 3000 }).then(() => true, () => false);
  const closed = () => bar.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false);
  const selected = () => frame().evaluate(() => getSelection().toString());
  const areas = () => frame().evaluate(() => [...document.querySelectorAll('.mark.highlight')].map(e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width }; }));
  const colored = n => frame().waitForFunction(c => (document.querySelectorAll('.mark.highlight').length > 0) === c, n, { timeout: 4000 }).then(() => true, () => false);
  // points on the first visible paragraph: [x, y] of its second line, and one some words further on
  const points = () => frame().evaluate(() => {
    const box = document.querySelector('#view').getBoundingClientRect();
    const p = [...document.querySelectorAll('#content p')].find(e => { const r = [...e.getClientRects()]; return r.length === 1 && r[0].left >= box.left - 1 && r[0].right <= box.right + 1 && r[0].top >= box.top + 60 && r[0].bottom <= box.bottom && r[0].height > 40; });
    const r = p.getBoundingClientRect(); return { x: r.left + 40, x2: r.left + Math.min(r.width - 30, 260), y: r.top + 12, text: p.textContent };
  });
  const marker = () => page.evaluate(() => [...document.querySelectorAll('#epubPlayer .readerTick.highlight')].map(t => { const b = t.getBoundingClientRect(), s = document.querySelector('#epubPlayer .pdfPlayerSlider'), l = s.getBoundingClientRect(); return { color: getComputedStyle(t).backgroundColor, below: b.top > l.top + l.height / 2 && b.bottom <= innerHeight, off: Math.abs((b.left + b.right) / 2 - (l.left + 8 + (s.value - s.min) / (s.max - s.min) * (l.width - 16))) }; }));
  const content = () => frame().evaluate(() => { const c = document.querySelector('#content'); return c.style.transform + c.closest('#view').scrollLeft; });
  const shot = name => page.screenshot({ path: `${SHOTS}/highlights-${mode}-${name}.png` });
  const isMobile = mode === 'mobile';
  // Playwright cannot long press like a finger, the selection itself is made by the browser there
  const select = async () => {
    const at = await points();
    if (isMobile) await frame().evaluate(({ x, x2, y }) => { const r = document.caretRangeFromPoint(x, y), t = document.caretRangeFromPoint(x2, y); getSelection().setBaseAndExtent(r.startContainer, r.startOffset, t.startContainer, t.startOffset); }, at);
    else { await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 60, at.y, { steps: 3 }); await page.mouse.move(at.x2, at.y, { steps: 5 }); await page.mouse.up(); }
    return at;
  };
  const tap = (x, y) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));

  await open(3);
  const before = await content();
  await select();
  check('selecting text offers to highlight it', await opened() && await action.textContent() === 'Highlight', await selected());
  check('and does not turn the page', await content() === before);
  const text = await selected();
  await shot('selected');
  check('nothing is saved without a click', (await entries()).length === 0);
  await action.click(); check('the bar closes', await closed());
  const [entry] = await entries();
  check('the highlight is stored with its text', entry?.type === 'highlight' && text.length > 5 && strip(entry.quote) === strip(text) && entry.end - entry.offset >= entry.quote.length, JSON.stringify([entry, text]));
  check('it is colored and nothing is selected any more', await colored(true) && await selected() === '');
  check('a yellow tick below the slider shows it near the handle, which is at the start of the page', (await marker()).length === 1 && (await marker()).every(t => t.color === 'rgb(234, 255, 0)' && t.below && t.off < 12), JSON.stringify(await marker()));
  check('dark text on the yellow marker', await frame().evaluate(() => getComputedStyle(document.querySelector('.mark.highlight')).backgroundColor === 'rgb(234, 255, 0)' && [...CSS.highlights.get('marker')].map(String).join('').length > 5));
  const [area] = await areas(); await shot('highlighted');

  // tap on it, tap beside it
  await tap(area.x, area.y); check('a tap on it offers to remove it', await opened() && await action.textContent() === 'Remove highlight');
  await tap(area.x, area.y + 150); check('the next tap only closes the bar', await closed() && await content() === before);
  await select(); await opened(); await tap(area.x, area.y + 150);
  check('a tap ends a selection without turning the page', await closed() && await selected() === '' && await content() === before);
  await select(); await opened(); await page.keyboard.press('Escape');
  check('Escape ends it too, the book stays open', await closed() && await selected() === '' && await page.locator('#epubPlayer').count() === 1);
  await select(); await opened(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(500);
  check('turning the page ends it', await bar.isHidden() && await selected() === '' && await content() !== before && !(await areas()).length);
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(500); await select(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(900);
  check('also before the bar is open', await bar.isHidden() && await selected() === '' && await content() !== before, await selected());
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(500); check('back on the page it is colored', await content() === before && await colored(true));

  // the same text after the layout changed
  const under = () => frame().evaluate(() => { const rs = [...document.querySelectorAll('.mark.highlight')].map(e => e.getBoundingClientRect()); return rs.map(r => { const a = document.caretRangeFromPoint(r.left + 1, r.top + r.height / 2), b = document.caretRangeFromPoint(r.right - 1, r.top + r.height / 2); const s = document.createRange(); s.setStart(a.startContainer, a.startOffset); s.setEnd(b.startContainer, b.startOffset); return s.toString(); }).join(''); });
  if (!process.env.BROWSER) {
    const near = async () => { const u = strip(await under()), q = strip(entry.quote); return u.length >= q.length - 6 && q.includes(u.slice(1, -1)); };
    check('the color is behind the stored text', await near(), await under());
    await page.keyboard.press('+'); await page.keyboard.press('+'); await page.waitForTimeout(700); check('also with a larger font', await near(), await under());
    await page.keyboard.press('0'); await page.waitForTimeout(500);
  }

  // reading goes on as before
  const size = page.viewportSize();
  const start = await content(); await tap(size.width * 0.95, size.height / 2); await page.waitForTimeout(700);
  check('a tap at the side still turns the page', await content() !== start);
  if (!isMobile) {
    const next = await content(); await page.mouse.dblclick(size.width * 0.95, size.height / 2); await page.waitForTimeout(700);
    check('two fast clicks at the side turn, they select nothing', await content() !== next && await selected() === '');
    const at = await points(); await page.mouse.dblclick(at.x + 260, at.y); check('a double click in the middle selects a word', await opened() && /^\s*\S+\s*$/.test(await selected()), await selected());
    await page.keyboard.press('Escape');
    // beyond the edge of the page
    const p = await points(), was = await content(); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(1190, 700, { steps: 8 }); await page.waitForTimeout(900); await page.mouse.up(); await page.waitForTimeout(300);
    check('selecting beyond the edge does not move the page', await content() === was && await opened(), await content()); await page.keyboard.press('Escape');
    const total = await frame().evaluate(() => { getSelection().selectAllChildren(document.querySelector('#content')); return document.querySelector('#content').textContent.length; });
    check('a whole chapter is offered, or refused if it is too long', await opened() && (total > 20000 ? /too much text/.test(await bar.textContent()) && await action.isHidden() : await action.isVisible()), `${total} ${await bar.textContent()}`);
    await page.keyboard.press('Escape'); await closed();
  }

  // the frame is not trusted: messages with wrong numbers
  await page.waitForTimeout(400);
  const forged = [{ start: 0, end: 1e9 }, { start: 5, end: 2 }, { start: -1, end: 4 }, { start: '0', end: '5' }, { start: 0, end: 5, id: 99999 }];
  for (const m of forged) await frame().evaluate(x => parent.postMessage({ type: 'selection', id: 1, ...x }, '*'), m);
  await frame().evaluate(() => { for (const key of [999, -1, '0', 'constructor']) for (let id = 0; id < 9; id++) for (let list = 0; list < 30; list++) parent.postMessage({ type: 'mark', id, list, key }, '*'); });
  await page.waitForTimeout(400); check('messages with wrong numbers are ignored', await bar.isHidden());

  // after opening the book again, with entries of another device
  const put = (id, body) => api('PUT', id, body, { 'If-None-Match': '*' });
  await put('11111111-1111-4111-8111-111111111111', { ...entry, id: undefined, revision: undefined, created: undefined, modified: undefined, offset: entry.offset + 30, end: entry.end + 30 });
  await put('22222222-2222-4222-8222-222222222222', { type: 'highlight', chapter: entry.chapter, offset: 0, end: 9, quote: 'Dieser Text steht nicht im Buch' });
  await open(3);
  check('it is still there after opening the book again', await colored(true));
  const found = await areas(); check('a moved one is found by its text, an unknown one is not colored', found.length > 1 && found.every(a => found.some(b => b !== a && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2)), JSON.stringify(found));
  await api('DELETE', '11111111-1111-4111-8111-111111111111', undefined, { 'If-Match': `"${(await entries()).find(e => e.id[0] === '1' && e.id[1] === '1' && e.id.endsWith('1111')).revision}"` });

  // search and highlight together
  await page.keyboard.press('Control+f'); await page.locator('#epubPlayer .pdfPlayerSearchInput').fill('Fluss'); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
  check('found words are colored beside it', await frame().evaluate(() => document.querySelectorAll('.mark:not(.highlight)').length > 0)); await page.keyboard.press('Escape');

  // no connection, then a full book
  await open(3); await colored(true);
  const unexpected = errors.splice(0);
  await page.route(/HeimstattReaderNotes/, r => r.abort());
  const [again] = await areas(); await tap(again.x, again.y); await opened(); await action.click(); await page.waitForTimeout(500);
  check('without a connection it says so and stays', /could not be saved/.test(await bar.textContent()) && (await areas()).length > 0, await bar.textContent()); await page.keyboard.press('Escape');
  await page.unroute(/HeimstattReaderNotes/); await page.route(/HeimstattReaderNotes/, r => r.request().method() === 'PUT' ? r.fulfill({ status: 413, json: { error: 'book-full' } }) : r.continue());
  await select(); await opened(); await action.click(); await page.waitForTimeout(500); check('a full book is named', /no space for more highlights/.test(await bar.textContent())); await shot('full');
  await page.unroute(/HeimstattReaderNotes/); await page.keyboard.press('Escape'); await closed();
  check('only these two errors were reported', errors.length === 2 && errors.every(e => e.startsWith('[Reader] highlights:')), errors.join(' | ')); errors.length = 0;
  check('Escape after an error', await frame().waitForFunction(() => getSelection().isCollapsed, null, { timeout: 2000 }).then(() => true, () => false), await selected());

  // remove
  for (let i = 0; i < 4 && (await areas()).length; i++) { const [a] = await areas(); await tap(a.x, a.y); await opened(); await action.click(); await closed(); await page.waitForTimeout(400); }
  check('removed on the page and on the server', !(await areas()).length && (await entries()).every(e => e.quote.startsWith('Dieser Text')), JSON.stringify(await entries()));

  // a tap on an area the frame has not redrawn yet must not reach another entry
  const size3 = Math.floor(entry.quote.length / 3);
  for (let i = 0; i < 3; i++) {
    const offset = entry.offset + i * size3;
    await put(`3333333${i}-3333-4333-8333-333333333333`, { type: 'highlight', chapter: entry.chapter, offset, end: offset + size3, quote: entry.quote.slice(i * size3, (i + 1) * size3) });
  }
  await open(3); await colored(true);
  const keyed = key => frame().evaluate(k => { const r = document.querySelector(`.mark.highlight[data-key="${k}"]`)?.getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, key);
  const ids = async () => (await entries()).filter(e => e.id.startsWith('3333333')).map(e => e.id[7]).join('');
  const old = await Promise.all([0, 1, 2].map(keyed));
  const all = await ids();
  await frame().evaluate(() => { window.held = []; });
  await tap(old[0].x, old[0].y); await opened(); await action.click(); await closed(); await page.waitForTimeout(500);
  const left = await ids();
  check('the frame still shows the old areas', all.length === 3 && left.length === 2 && await keyed(2) && await frame().evaluate(() => window.held.length > 0), `${all} ${left}`);
  await tap(old[1].x, old[1].y); await page.waitForTimeout(500);
  check('a tap on an old area opens no other entry', await bar.isHidden() && await ids() === left, await bar.textContent());
  await frame().evaluate(() => { const list = window.held; window.held = null; for (const data of list) window.dispatchEvent(Object.defineProperty(new MessageEvent('message', { data }), 'source', { value: window.parent })); });
  await page.waitForTimeout(300); await tap(old[1].x, old[1].y); await opened(); await action.click(); await closed(); await page.waitForTimeout(400);
  check('after redrawing the same tap removes the entry below it', left.length === 2 && await ids() === left[1], `${left} ${await ids()}`);
  await clear(); await open(3);

  // scrolling
  const toggleMode = async () => {
    for (let i = 0; i < 4 && await page.evaluate(() => document.querySelector('#epubPlayer .bookOsdRow').style.opacity === '0'); i++) {
      if (isMobile) await page.touchscreen.tap(size.width / 2, size.height * 0.1); else await page.mouse.move(500 + 20 * i, 420 + i);
      await page.waitForTimeout(500);
    }
    await page.locator('#epubPlayer .bookOsd button').filter({ has: page.locator('.view_day, .auto_stories') }).first().click();
  };
  await toggleMode();
  await page.waitForTimeout(700);
  const isScroll = await frame().evaluate(() => document.documentElement.dataset.mode === 'scroll');
  check('the view can be switched to scrolling', isScroll);
  if (isScroll) {
    await page.waitForTimeout(300); await select(); await opened(); await action.click(); await closed(); check('highlighting works while scrolling', await colored(true));
    const position = await frame().evaluate(() => { const v = document.querySelector('#view'); v.scrollTop += 200; return v.scrollTop; }); await page.waitForTimeout(500);
    check('and the text can still be scrolled', position > 0 && await frame().evaluate(() => document.querySelector('#view').scrollTop) === position);
    await shot('scroll');
    await toggleMode();
  }
  await clear();
  check('no errors', errors.length + unexpected.length === 0, [...unexpected, ...errors].join(' | '));
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
