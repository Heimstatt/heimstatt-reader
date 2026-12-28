// Tests the notes of highlights and their list in the EPUB reader against a running Jellyfin.
// JF_URL, JF_USER, JF_PW_FILE, JF_EPUB (item id), SHOTS, DIST (see epub.cjs). Usage: node noteText.cjs desktop|mobile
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
  const content = () => frame().evaluate(() => { const c = document.querySelector('#content'); return c.style.transform + c.closest('#view').scrollLeft; });
  const shot = name => page.screenshot({ path: `${SHOTS}/notetext-${mode}-${name}.png` });
  const isMobile = mode === 'mobile';
  // Playwright cannot long press like a finger, the selection itself is made by the browser there
  const select = async () => {
    const at = await points();
    if (isMobile) await frame().evaluate(({ x, x2, y }) => { const r = document.caretRangeFromPoint(x, y), t = document.caretRangeFromPoint(x2, y); getSelection().setBaseAndExtent(r.startContainer, r.startOffset, t.startContainer, t.startOffset); }, at);
    else { await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 60, at.y, { steps: 3 }); await page.mouse.move(at.x2, at.y, { steps: 5 }); await page.mouse.up(); }
    return at;
  };
  const tap = (x, y) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));

  const editor = page.locator('#epubPlayer .readerNote');
  const input = editor.locator('.readerNoteInput'), status = editor.locator('.readerNoteStatus'), other = editor.locator('.readerNoteOther');
  const save = editor.locator('.readerNoteSave'), cancel = editor.locator('.readerNoteCancel');
  const noteButton = bar.locator('.readerSelectionNote');
  const editorClosed = () => editor.waitFor({ state: 'hidden', timeout: 4000 }).then(() => true, () => false);
  const says = async (what, where = status) => { for (let i = 0; i < 40; i++) { if (what.test(await where.textContent())) return true; await page.waitForTimeout(100); } return false; };
  // what another device does meanwhile
  const change = async (text, e) => { e ||= (await entries())[0]; const { type, chapter, offset, end, quote } = e; return api('PUT', e.id, { type, chapter, offset, end, quote, ...(text && { text }) }, { 'If-Match': `"${e.revision}"` }); };
  const tapMark = async () => { await colored(true); const [a] = await areas(); await tap(a.x, a.y); return opened(); };
  const edit = async text => { await tapMark(); await noteButton.click(); if (text !== undefined) await input.fill(text); };

  // a note for selected text
  await open(3); const before = await content();
  await select(); await opened(); const text = await selected();
  check('selected text offers a note', await noteButton.textContent() === 'Add a note');
  await noteButton.click();
  check('the field opens with the text of the book', await editor.isVisible() && strip(await editor.locator('.readerNoteQuote').textContent()) === strip(text) && await bar.isHidden(), await editor.textContent());
  check('and has the focus', await page.evaluate(() => document.activeElement.className === 'readerNoteInput'));
  check('nothing is saved yet', (await entries()).length === 0);
  const evil = '<img src=x onerror="window.hacked=1"> 0+-f "ä" 😀';
  await page.keyboard.type(evil); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('PageDown'); await page.keyboard.press('Enter'); await page.keyboard.type('zweite Zeile');
  check('keys write and do not move the book', await input.inputValue() === `${evil}\nzweite Zeile` && await content() === before, await input.inputValue());
  await shot('field');
  await save.click(); check('it closes after saving', await editorClosed());
  let [entry] = await entries();
  check('highlight and note are stored', entry?.type === 'highlight' && entry.text === `${evil}\nzweite Zeile` && strip(entry.quote) === strip(text), JSON.stringify(entry));
  check('the text is colored', await colored(true) && await selected() === '');

  // read, change, delete the note
  await tapMark();
  check('a tap shows the note as text', await bar.locator('.readerSelectionText').textContent() === entry.text && await bar.locator('img').count() === 0 && !await page.evaluate(() => window.hacked) && await noteButton.textContent() === 'Edit note'); await shot('bar');
  await noteButton.click(); check('the field has the note', await input.inputValue() === entry.text);
  await cancel.click(); check('closing without a change does not ask', await editorClosed() && await selected() === '');
  await edit('geändert'); await page.keyboard.press('Escape');
  check('an unsaved note is not closed at once', await editor.isVisible() && await says(/not saved yet/) && await input.inputValue() === 'geändert');
  await page.keyboard.type('!'); check('typing goes on', await status.textContent() === '' && await input.inputValue() === 'geändert!');
  await cancel.dblclick(); check('a double click does not throw it away', await editor.isVisible() || isMobile);
  if (await editor.isVisible()) { await frame().evaluate(() => { for (let i = 0; i < 4; i++) parent.postMessage({ type: 'key', key: 'Escape', code: 'Escape', keyCode: 27 }, '*'); }); await page.waitForTimeout(300); check('nor do messages of the frame', await editor.isVisible() && await input.inputValue() === 'geändert!'); }
  await page.keyboard.press('Escape'); if (await editor.isVisible()) await page.keyboard.press('Escape');
  check('the second time does', await editorClosed() && (await entries())[0].text === entry.text);
  await edit('x'.repeat(4001)); await save.click(); check('a long note is refused, not cut', await says(/4001 characters, 4000/) && (await input.inputValue()).length === 4001 && (await entries())[0].text === entry.text);
  await input.fill('x'.repeat(4000)); await save.click(); check('4000 characters are possible', await editorClosed() && (await entries())[0].text.length === 4000);
  await edit('  '); await save.click(); check('an empty field removes only the note', await editorClosed() && (await entries()).length === 1 && !('text' in (await entries())[0]));

  // another device was faster
  await edit('mein Text'); await change('vom Handy'); await save.click();
  check('a change of another device is shown, the own text stays', await says(/another device/) && await other.textContent() === 'vom Handy' && await input.inputValue() === 'mein Text' && (await entries())[0].text === 'vom Handy'); await shot('conflict');
  await save.click(); check('saving again replaces it', await editorClosed() && (await entries())[0].text === 'mein Text');
  await edit('gleich'); await change('gleich'); await save.click(); check('the same text is no conflict', await editorClosed());
  await edit('neuer'); await change(''); await save.click(); check('a deleted note', await says(/was deleted/) && await input.inputValue() === 'neuer' && await other.isHidden()); await save.click(); await editorClosed();
  await edit('bleibt'); const [gone] = await entries(); await api('DELETE', gone.id, undefined, { 'If-Match': `"${gone.revision}"` }); await save.click();
  check('a deleted highlight', await says(/highlight was removed/) && await input.inputValue() === 'bleibt'); await save.click();
  check('is created again with the text', await editorClosed() && (await entries()).length === 1 && (await entries())[0].text === 'bleibt' && await colored(true));

  // connection: refused, and an answer that gets lost
  const expected = async n => { const list = errors.splice(0); check('only expected errors were reported', list.length === n && list.every(e => e.startsWith('[Reader] note:')), list.join(' | ')); };
  check('no errors so far', !errors.length, errors.join(' | ')); errors.length = 0;
  await edit('offline'); await page.route(/HeimstattReaderNotes/, r => r.abort()); await save.click();
  check('without a connection the text stays', await says(/could not be saved/) && await input.inputValue() === 'offline' && await save.isEnabled());
  await page.unroute(/HeimstattReaderNotes/); await save.click(); check('and can be saved later', await editorClosed() && (await entries())[0].text === 'offline'); await expected(1);
  await clear(); await open(3); await select(); await opened(); await noteButton.click(); await input.fill('nur einmal');
  await page.route(/HeimstattReaderNotes/, async r => { if (r.request().method() === 'PUT') { await r.fetch(); await r.abort(); } else await r.continue(); });
  await save.click(); await says(/could not be saved/); await page.unroute(/HeimstattReaderNotes/); await input.fill('nur einmal, geändert'); await save.click();
  check('a lost answer does not store it twice', await editorClosed() && (await entries()).length === 1 && (await entries())[0].text === 'nur einmal, geändert', JSON.stringify(await entries())); await expected(1);
  await clear(); await open(3); await select(); await opened(); await noteButton.click(); await input.fill('erster Versuch');
  await page.route(/HeimstattReaderNotes/, async r => { if (r.request().method() === 'PUT') { await r.fetch(); await r.abort(); } else await r.continue(); });
  await save.click(); await says(/could not be saved/); await page.unroute(/HeimstattReaderNotes/); await change('vom Handy'); await input.fill('zweiter Versuch'); await save.click();
  check('after a lost answer another device is not overwritten', await says(/another device/) && await other.textContent() === 'vom Handy' && (await entries())[0].text === 'vom Handy' && await input.inputValue() === 'zweiter Versuch', JSON.stringify(await entries()));
  await save.click(); check('saving again replaces it, there is still one', await editorClosed() && (await entries()).length === 1 && (await entries())[0].text === 'zweiter Versuch'); await expected(1);
  await edit('voll'); await page.route(/HeimstattReaderNotes/, r => r.request().method() === 'PUT' ? r.fulfill({ status: 413, json: { error: 'user-full' } }) : r.continue()); await save.click();
  check('no space is named, the text stays', await says(/no space for more notes/) && await input.inputValue() === 'voll'); await page.unroute(/HeimstattReaderNotes/); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await editorClosed(); await expected(1);

  // the list
  [entry] = await entries();
  const put = (id, body) => api('PUT', id, body, { 'If-None-Match': '*' });
  await put('11111111-1111-4111-8111-111111111111', { type: 'bookmark', chapter: entry.chapter, offset: 0 });
  await put('22222222-2222-4222-8222-222222222222', { type: 'highlight', chapter: entry.chapter, offset: 1, end: 9, quote: 'Dieser Text steht nicht im Buch', text: evil });
  await page.keyboard.press('Home'); await page.waitForTimeout(800);
  const panel = page.locator('#epubPlayer .readerBookmarks'), rows = panel.locator('.readerBookmark');
  const openList = async () => {
    for (let i = 0; i < 4 && await page.evaluate(() => document.querySelector('#epubPlayer .bookOsdRow').style.opacity === '0'); i++) {
      const size = page.viewportSize(); if (isMobile) await page.touchscreen.tap(size.width / 2, size.height * 0.1); else await page.mouse.move(500 + 20 * i, 420 + i); await page.waitForTimeout(500);
    }
    await page.locator('#epubPlayer .bookOsd button').filter({ has: page.locator('.toc') }).click(); await page.locator('#epubPlayer .readerTab[data-panel=bookmarks]:visible').click(); await panel.waitFor();
    await page.waitForFunction(() => !document.querySelector('#epubPlayer .readerBookmarksToggle').disabled);
  };
  await openList();
  check('bookmarks and highlights in the order of the book', await rows.count() === 3 && await panel.locator('.readerBookmark.highlight').count() === 2 && !/highlight/.test(await rows.first().getAttribute('class')) && strip(await rows.nth(2).locator('.readerBookmarkQuote').textContent()) === strip(entry.quote), await panel.textContent());
  check('with their notes, as text', await rows.nth(1).locator('.readerBookmarkNote').textContent() === evil && await rows.nth(2).locator('.readerBookmarkNote').textContent() === entry.text && await panel.locator('img').count() === 0 && !await page.evaluate(() => window.hacked)); await shot('list');
  await rows.nth(1).locator('.readerBookmarkOpen').click(); check('a highlight that is not in the book says so', await says(/not found in the book/, rows.nth(1)));
  await rows.nth(1).locator('.readerBookmarkEdit').click(); await input.fill('aus der Liste'); await save.click();
  check('a note can be changed in the list', await editorClosed() && await panel.isVisible() && await rows.nth(1).locator('.readerBookmarkNote').textContent() === 'aus der Liste' && (await entries()).some(e => e.text === 'aus der Liste'));
  await rows.nth(1).locator('.readerBookmarkRemove').click(); check('deleting a note asks first', await says(/also deletes your note/, panel) && (await entries()).length === 3);
  await page.waitForTimeout(700); await rows.nth(1).locator('.readerBookmarkRemove').click(); await page.waitForFunction(() => document.querySelectorAll('#epubPlayer .readerBookmark').length === 2).catch(() => 0);
  check('the second tap deletes it', (await entries()).length === 2 && !(await entries()).some(e => e.text === 'aus der Liste'));
  await rows.nth(1).locator('.readerBookmarkOpen').click(); await panel.waitFor({ state: 'hidden' }); await page.waitForTimeout(1000);
  check('a tap in the list opens the page', await colored(true) && await content() !== before.replace(/.*/, '') && (await areas()).some(a => a.x > 0 && a.x < page.viewportSize().width));
  await openList(); await rows.nth(0).locator('.readerBookmarkRemove').click(); await page.waitForFunction(() => document.querySelectorAll('#epubPlayer .readerBookmark').length === 1).catch(() => 0);
  check('a bookmark is removed at once', (await entries()).every(e => e.type === 'highlight') && (await entries()).length === 1); await panel.locator('.readerBookmarksClose').click();

  // the bar asks as well
  await tapMark(); await action.click(); check('the bar asks before a note is lost', await action.textContent() === 'Remove it with its note?' && (await entries()).length === 1);
  await page.waitForTimeout(700); await action.click(); check('then it is removed', await closed() && !(await entries()).length && await colored(false));
  await openList(); check('the empty list says so', /No bookmarks or highlights yet/.test(await panel.textContent()));
  await clear();
  check('no errors', !errors.length, errors.join(' | '));
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  await browser.close(); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.log('ERR', e.message.slice(0, 600)); process.exit(2); });
