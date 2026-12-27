// Reads harmless and hostile books in a browser, without Jellyfin. Usage: PLAYWRIGHT=... node epubBook.cjs
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { createRequire } = require('node:module');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');
const web = path.join(__dirname, '../web/');
const esbuild = createRequire(web + 'package.json')('esbuild');
const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${ok ? '' : info}`); };
const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), `\n  got  ${JSON.stringify(a)}\n  want ${JSON.stringify(b)}`);

function archive(files) {
  const parts = [], dir = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(content), data = deflateRawSync(raw);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(l, n, data); dir.push(c, n); offset += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22), k = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(k, 8); e.writeUInt16LE(k, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, d, e]);
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const xhtml = body => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title><script>x()</script></head><body>${body}</body></html>`;
const opf = (extra = '', items = '', refs = '<itemref idref="a"/><itemref idref="b"/>') => `<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title> My  Book </dc:title><dc:language>de</dc:language>${extra}</metadata><manifest><item id="a" href="text/a%20b.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/b.xhtml" media-type="application/xhtml+xml"/><item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>${items}</manifest><spine>${refs}</spine></package>`;
const make = (a, more = {}) => archive({
  mimetype: 'application/epub+zip',
  'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="O/p.opf"/></rootfiles></container>',
  'O/p.opf': opf(), 'O/text/a b.xhtml': xhtml(a), 'O/text/b.xhtml': xhtml('<p>two</p>'), 'O/img/c.png': png, 'O/img/d.svg': '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"/>',
  'O/nav.xhtml': xhtml('<nav epub:type="landmarks"><ol><li><a href="text/b.xhtml">no</a></li></ol></nav><nav epub:type="toc"><ol><li><a href="text/a%20b.xhtml">One</a><ol><li><a href="text/a%20b.xhtml#s%C3%A4">Part</a></li></ol></li><li><a href="https://x.example/">Web</a></li><li><a href="../../e">Out</a></li></ol></nav>'),
  ...more });

(async () => {
  const { outputFiles } = await esbuild.build({ stdin: { contents: "export * from './zip.js'; export * from './book.js'; export * from './model.js';", resolveDir: web + 'src/plugins/epubPlayer' }, bundle: true, write: false, format: 'iife', globalName: 'E', target: 'safari15.4' });
  const browser = await chromium.launch(); const page = await browser.newPage();
  const requests = []; page.on('request', r => { if (!r.url().startsWith('data:')) requests.push(r.url()); });
  await page.goto('about:blank'); await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => { window.x = () => { window.ran = true; }; });
  const read = buffer => page.evaluate(async b64 => {
    try {
      const book = await E.Book.open(new E.Zip(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer));
      const model = await book.readChapter(book.chapters[0]);
      return { title: book.title, language: book.language, chapters: book.chapters, contents: book.contents, model, text: E.modelToText(model) };
    } catch (e) { return { error: `${e.name}: ${e.message}` }; }
  }, buffer.toString('base64'));
  const model = async (a, more) => { const r = await read(make(a, more)); return r.error || r.model; };

  const b = await read(make('<h1 id="sä">One</h1>\n<p class="x" style="color:red">Hello <em>you</em>&#160;there<br/>next</p>'));
  same('title, language, order', [b.title, b.language, b.chapters], ['My Book', 'de', ['O/text/a b.xhtml', 'O/text/b.xhtml']]);
  same('table of contents, only links into the book', b.contents, [{ title: 'One', path: 'O/text/a b.xhtml', fragment: '', level: 0 }, { title: 'Part', path: 'O/text/a b.xhtml', fragment: 'sä', level: 1 }]);
  same('chapter without classes and styles', b.model, [['h1', { id: 'sä' }, ['One']], '\n', ['p', {}, ['Hello ', ['em', {}, ['you']], '\u00a0there', ['br', {}, []], 'next']]]);
  same('text for speed reading', b.text, 'One\nHello you there\nnext');

  same('scripts, styles, frames and forms are gone', await model('<script>x()</script><style>*{}</style><iframe src="b.xhtml">f</iframe><object data="a"><p>o</p></object><form><input value="1"/></form><video src="v"/><p onclick="x()" onload="x()">k</p>'), [['p', {}, ['k']]]);
  same('unknown elements lose their tag', await model('<foo onclick="x()">a<constructor>b</constructor></foo>'), ['a', 'b']);
  same('dangerous links are no links', await model('<a href="javascript:x()">1</a><a href=" java&#10;script:x()">2</a><a href="data:text/html,x">3</a><a href="//evil.example/">4</a><a href="../../../e">5</a><a href="vbscript:x">6</a><a href="file:///etc/passwd">7</a><a href="blob:x">8</a>'), ['1', ['a', { to: ['O/text/java\nscript:x()', ''] }, ['2']], '3', '4', '5', '6', '7', '8']);
  same('good links', await model('<a href="b.xhtml#n1">n</a><a href="#top">t</a><a href="HTTPS://example.org/a">w</a><a id="n2">z</a>'), [['a', { to: ['O/text/b.xhtml', 'n1'] }, ['n']], ['a', { to: ['O/text/a b.xhtml', 'top'] }, ['t']], ['a', { url: 'https://example.org/a' }, ['w']], ['a', { id: 'n2' }, ['z']]]);
  same('images only from the book', await model('<img src="https://evil.example/t.png" alt="far"/><img src="//evil.example/t.png"/><img src="data:image/svg+xml,x"/><img src="../img/c.png" alt="near" onerror="x()" srcset="https://evil.example/2.png 2x"/>'), ['far', ['img', { src: 'O/img/c.png', alt: 'near' }, []]]);
  same('SVG: only its bitmap', await model('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="x()"><script>x()</script><foreignObject><p>f</p></foreignObject><image xlink:href="../img/c.png"/><image href="https://evil.example/x.png"/></svg>'), [['img', { src: 'O/img/c.png', alt: '' }, []]]);
  same('attributes with limits', await model('<table><tbody><tr><td colspan="2" rowspan="99999">c</td></tr></tbody></table><p dir="rtl" xml:lang="ar" lang="&quot;&gt;">r</p>'), [['table', {}, [['tbody', {}, [['tr', {}, [['td', { colspan: 2 }, ['c']]]]]]]], ['p', { dir: 'rtl' }, ['r']]]);
  const broken = await read(archive({ mimetype: '', 'META-INF/container.xml': '<c><rootfile full-path="O/p.opf"/></c>', 'O/p.opf': opf(), 'O/text/a b.xhtml': '<html><body><p>one<p>two<img src=x onerror=x()><script>x()</script>', 'O/text/b.xhtml': '' }));
  same('sloppy HTML is read as well', broken.model, [['p', {}, ['one']], ['p', {}, ['two', ['img', { src: 'O/text/x', alt: '' }, []]]]]);

  const error = async (name, buffer, message) => { const r = await read(buffer); check(name, r.error === message, r.error || 'was opened'); };
  await error('entities (billion laughs)', make('', { 'O/text/a b.xhtml': '<!DOCTYPE html [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><html xmlns="http://www.w3.org/1999/xhtml"><body>&b;</body></html>' }), 'BookError: document defines entities');
  await error('nested too deeply', make('<div>'.repeat(400) + '</div>'.repeat(400)), 'BookError: chapter is nested too deeply');
  await error('too many elements', make('<i/>'.repeat(300001)), 'BookError: chapter is too large');
  await error('fixed layout', make('', { 'O/p.opf': opf('<meta property="rendition:layout">pre-paginated</meta>') }), 'BookError: fixed layout');
  const enc = a => `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"><EncryptionMethod Algorithm="${a}"/></EncryptedData></encryption>`;
  await error('copy protection', make('', { 'META-INF/encryption.xml': enc('http://www.w3.org/2001/04/xmlenc#aes128-cbc') }), 'BookError: copy protection');
  same('obfuscated fonts are fine', await model('f', { 'META-INF/encryption.xml': enc('http://www.idpf.org/2008/embedding') }), ['f']);
  await error('package outside of the book', archive({ 'META-INF/container.xml': '<c><rootfile full-path="../../p.opf"/></c>' }), 'ZipError: file is missing');
  await error('no chapters', make('', { 'O/p.opf': opf('', '', '') }), 'BookError: book has no content');

  const ncx = await read(make('', { 'O/p.opf': opf('', '<item id="x" href="t.ncx" media-type="application/x-dtbncx+xml"/>').replace('properties="nav"', ''), 'O/t.ncx': '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><navLabel><text>Alt</text></navLabel><content src="text/b.xhtml#q"/><navPoint><navLabel><text>Sub</text></navLabel><content src="text/b.xhtml"/></navPoint></navPoint></navMap></ncx>' }));
  same('contents of EPUB 2', ncx.contents.map(c => [c.title, c.fragment, c.level]), [['Alt', 'q', 0], ['Sub', '', 1]]);
  same('images by content, no SVG', await page.evaluate(async b64 => { const z = new E.Zip(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer); const k = await E.Book.open(z); return [(await k.readImage('O/img/c.png')).type, await k.readImage('O/img/d.svg'), await k.readImage('nope')]; }, make('').toString('base64')), ['image/png', null, null]);
  await page.waitForTimeout(300);
  check('nothing of the books ran', !await page.evaluate(() => window.ran));
  check('nothing was requested', requests.filter(r => r !== 'about:blank').length === 0, requests.join());
  await browser.close(); console.log(`${results.filter(Boolean).length}/${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('ERR', e.message.slice(0, 800)); process.exit(2); });
