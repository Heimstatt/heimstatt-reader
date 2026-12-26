// node --test test/speedReader.test.mjs (after npm ci in web/): the speed reader without a browser, for long and broken documents
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../web/', import.meta.url));
const esbuild = createRequire(`${root}package.json`)('esbuild');
globalThis.window = { addEventListener() {}, removeEventListener() {} };

const node = () => {
    const classes = new Set();
    return {
        style: {}, textContent: '', clientWidth: 1000,
        classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
        addEventListener() {}, removeEventListener() {}, focus() {}, getBoundingClientRect: () => ({ width: 10 }),
        children: {}, querySelector(name) { return this.children[name] ??= node(); }
    };
};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 10 }) }) }) };
globalThis.getComputedStyle = () => ({ fontWeight: '400', fontSize: '40px', fontFamily: 'serif' });
console.warn = () => {};

const built = await esbuild.build({
    stdin: { contents: "export * from './src/plugins/pdfPlayer/speedReader.js'; export { default as strings } from './src/lib/globalize/strings.js';", resolveDir: root },
    bundle: true, write: false, format: 'esm',
    plugins: [{ name: 'host', setup(b) { b.onLoad({ filter: /src\/host\.js$/ }, () => ({ contents: "export const host = { globalize: { translate: k => k, getCurrentLocale: () => 'en' } };" })); } }]
});
const { PdfSpeedReader, hasText } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].contents).toString('base64')}`);

/** pages: text of a page, '' for none, an Error if it cannot be read */
const makeBook = (pages, onRead = () => {}) => ({
    numPages: pages.length,
    getPage: async n => ({ getTextContent: async () => {
        onRead(n);
        if (pages[n - 1] instanceof Error) throw pages[n - 1];
        return { items: [{ str: pages[n - 1], hasEOL: true }] };
    } })
});
const make = book => {
    const element = node();
    const visited = [];
    const reader = new PdfSpeedReader(element, book, { wpm: 1000, onPage: n => visited.push(n), onWpm() {}, onClose() {} });
    return { reader, visited, notice: element.querySelector('.pdfPlayerSpeedNotice') };
};

test('the cache stays small while searching through many pages without text', async () => {
    for (const last of ['', 'The end.']) {
        let most = 0;
        const pages = ['Five words are on here.', ...Array(500).fill(''), last];
        const { reader } = make(makeBook(pages, () => { most = Math.max(most, reader.cache.size); }));
        await reader.open(1, 1);
        await reader.goToPage(2, 1);
        assert.equal(reader.page, last ? 502 : 1);
        assert.ok(most > 0 && most <= 5 && reader.cache.size <= 5, `${most} pages kept`);
    }
});

test('a page that cannot be read is named and not called empty', async () => {
    const { reader, notice, visited } = make(makeBook(['Five words are on here.', '', new Error('broken'), 'Fourth page.']));
    await reader.open(1, 1);
    reader.toggle();
    await reader.goToPage(2, 1);
    assert.equal(notice.textContent, 'Page 2 without text. The text of page 3 could not be read');
    assert.equal(notice.classList.contains('hide'), false);
    assert.equal(reader.playing, false);
    assert.deepEqual([reader.page, visited.at(-1)], [3, 3]);
    // playing on is the decision of the reader
    reader.toggle();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(reader.page, 4);
    reader.back();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(notice.textContent, 'The text of page 3 could not be read');
    reader.destroy();
});

test('a broken last page is not the end of the document', async () => {
    const { reader, notice } = make(makeBook(['Five words are on here.', new Error('broken')]));
    await reader.open(1, 1);
    await reader.goToPage(2, 1);
    assert.equal(notice.textContent, 'The text of page 2 could not be read');
    reader.destroy();
});

test('one broken page does not hide the button', async () => {
    assert.equal(await hasText(makeBook([new Error('broken'), 'Five words are on here.'])), true);
    assert.equal(await hasText(makeBook(['', '', '', '', '', 'Five words are on page six.'])), false);
});
