import assert from 'node:assert/strict';
import test from 'node:test';

import { limitSearch, SearchableDocument } from '../web/src/plugins/pdfPlayer/searchText.js';
import EpubFinder from '../web/src/plugins/epubPlayer/finder.js';

/** A document whose pages have parts of ten characters, counts what is read. */
function book(numPages, parts) {
    const read = { pages: 0, parts: 0 };
    return { read, numPages, getPage: async () => { read.pages++; return { streamTextContent: () => { let left = parts; return new ReadableStream({ pull(c) { if (!left--) return c.close(); read.parts++; c.enqueue({ items: [{ str: '0123456789' }] }); } }, { highWaterMark: 0 }); } }; } };
}
const isSilent = promise => Promise.race([promise.then(() => false), new Promise(resolve => setTimeout(resolve, 50, true))]);
const readAll = async (doc, pages) => { let length = 0; for (let i = 1; i <= pages; i++) length += (await (await doc.getPage(i)).getTextContent()).items.length * 10; return length; };

test('a normal document is read completely', async () => {
    const doc = new SearchableDocument(book(5, 3), { text: 1000, pageText: 100, pages: 10 });
    assert.equal(await readAll(doc, 5), 150); assert.equal(doc.getLimit(), null);
});

test('stops at the limit of the document, a page and the number of pages', async () => {
    let source = book(50, 5); let doc = new SearchableDocument(source, { text: 200, pageText: 100, pages: 100 });
    assert.equal(await readAll(doc, 50), 200); assert.equal(source.read.pages, 4); assert.equal(doc.getLimit(), 4);
    source = book(1, 1e6); doc = new SearchableDocument(source, { text: 1e9, pageText: 100, pages: 100 });
    assert.equal(await readAll(doc, 1), 100); assert.equal(source.read.parts, 10); assert.equal(doc.getLimit(), 1);
    source = book(50, 0); doc = new SearchableDocument(source, { text: 200, pageText: 100, pages: 7 });
    await readAll(doc, 50); assert.equal(source.read.pages, 7); assert.equal(doc.getLimit(), 7);
});

test('a single part larger than the limit is cut', async () => {
    const huge = { numPages: 9, getPage: async () => ({ streamTextContent: () => new ReadableStream({ start(c) { c.enqueue({ items: [{ str: 'a'.repeat(30) }, { type: 'mark' }, { str: 'b'.repeat(5000) }, { str: 'c'.repeat(5000) }] }); } }) }) };
    const read = async (doc, i) => (await (await doc.getPage(i)).getTextContent()).items.map(({ str }) => str || '').join('');
    const doc = new SearchableDocument(huge, { text: 150, pageText: 100, pages: 9 });
    assert.equal(await read(doc, 1), 'a'.repeat(30) + 'b'.repeat(70)); // limit of the page
    assert.equal(await read(doc, 2), 'a'.repeat(30) + 'b'.repeat(20)); // what is left of the document
    assert.equal(await read(doc, 3), ''); assert.equal(doc.length, 150); assert.equal(doc.getLimit(), 2);
});

test('nothing is read once the document is closed', async () => {
    const source = book(50, 5); const doc = new SearchableDocument(source); await readAll(doc, 2);
    const running = (await doc.getPage(3)).getTextContent(); doc.close();
    assert.ok(await isSilent(running)); assert.ok(await isSilent(readAll(doc, 50))); assert.ok(source.read.pages <= 3);
});

test('errors are reported while the document is open only', async () => {
    let fail; const doc = new SearchableDocument({ getPage: () => new Promise((_, reject) => { fail = reject; }) });
    const open = (await doc.getPage(1)).getTextContent(); fail(new Error('damaged')); await assert.rejects(open, /damaged/);
    const closed = (await doc.getPage(2)).getTextContent(); doc.close(); fail(new Error('Transport destroyed')); assert.ok(await isSilent(closed));
});

test('the search in a book stops at the limits', async () => {
    const search = async (sizes, text) => {
        let read = 0; const finder = new EpubFinder({ sizes, readChapter: async () => { read++; return [['p', {}, [text]]]; }, getPosition: () => ({ chapter: 0, start: 0 }), onSelect() {}, onChange() {} });
        await finder.search('wort'); return { read, limit: finder.limit, total: finder.getCount().total };
    };
    assert.deepEqual(await search([1, 1, 1], 'Wort'), { read: 3, limit: null, total: 3 });
    assert.deepEqual(await search([4e7, 2e7, 4e7, 1], 'Wort'), { read: 2, limit: 2, total: 2 });
    assert.deepEqual(await search(Array(20).fill(1), 'x'.repeat(2e6)), { read: 3, limit: 3, total: 0 });
    assert.deepEqual(await search(Array(20).fill(1), 'wort '.repeat(3000)), { read: 2, limit: 2, total: 5000 });
});

test('the controller cannot be given an unlimited document, and a running search ends quietly', async () => {
    class Controller { constructor() { this._pdfDocument = null; } setDocument(d) { this._pdfDocument = d; } }
    const source = book(50, 5); const controller = new (limitSearch(Controller))({ eventBus: { dispatch() {} } });
    controller.setDocument(source); const first = controller._pdfDocument; assert.ok(first instanceof SearchableDocument);
    controller.setDocument(source); assert.equal(controller._pdfDocument, first);
    controller.setDocument(null); controller.setDocument(null); assert.equal(controller.getLimit(), null);
    assert.ok(await isSilent(readAll(controller._pdfDocument, 50))); assert.equal(source.read.pages, 0);
    controller.setDocument(book(1, 1)); assert.notEqual(controller._pdfDocument, first);
});
