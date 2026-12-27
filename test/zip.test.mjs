// node --test test/zip.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { isSafePath, Zip, ZipError } from '../web/src/plugins/epubPlayer/zip.js';

/** files: [name, content, overrides of what the archive claims] */
function archive(files, { comment = '', count = files.length } = {}) {
    const parts = [], directory = [];
    let offset = 0;
    for (const [name, content, claim = {}] of files) {
        const n = Buffer.from(name), raw = Buffer.from(content), method = claim.method ?? 8;
        const data = claim.data ?? (method === 8 ? deflateRawSync(raw) : raw);
        const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(n.length, 26);
        const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(claim.flags ?? 0, 8); c.writeUInt16LE(method, 10);
        c.writeUInt32LE(claim.compressed ?? data.length, 20); c.writeUInt32LE(claim.size ?? raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(claim.offset ?? offset, 42);
        parts.push(local, n, data); directory.push(c, n); offset += 30 + n.length + data.length;
    }
    const d = Buffer.concat(directory), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(comment.length, 20);
    const all = Buffer.concat([...parts, d, end, Buffer.from(comment)]);
    return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}
const text = async (zip, name) => new TextDecoder().decode(await zip.read(name));
const refused = message => err => err instanceof ZipError && err.message === message;

test('reads stored and packed files', async () => {
    const zip = new Zip(archive([['mimetype', 'application/epub+zip', { method: 0 }], ['OEBPS/', '', { method: 0 }], ['OEBPS/Käse 1.xhtml', 'ä'.repeat(5000)]], { comment: 'hello' }));
    assert.equal(await text(zip, 'mimetype'), 'application/epub+zip');
    assert.equal(await text(zip, 'OEBPS/Käse 1.xhtml'), 'ä'.repeat(5000));
    assert.deepEqual([zip.has('OEBPS/'), zip.has('OEBPS'), zip.has('constructor')], [false, false, false]);
    await assert.rejects(zip.read('nothing'), refused('file is missing'));
});
test('names leading out of the book are refused', () => {
    for (const name of ['../a', 'a/../../b', '/etc/passwd', 'a//b', './a', 'a\\..\\b', 'C:/a', 'http://a/b', 'a\0b', '..', '../']) {
        assert.throws(() => new Zip(archive([[name, 'x']])), refused('unsafe file name'), name);
    }
    assert.ok(isSafePath('OEBPS/..a/b..xhtml'));
    assert.throws(() => new Zip(archive([['a', '1'], ['a', '2']])), refused('file name is used twice'));
});
test('limits', () => {
    const limits = { archive: 10000, entries: 3, entry: 1000, total: 1500 };
    assert.throws(() => new Zip(archive([['a', Buffer.alloc(20000), { method: 0 }]]), limits), refused('archive is too large'));
    assert.throws(() => new Zip(archive(['a', 'b', 'c', 'd'].map(n => [n, 'x'])), limits), refused('too many files'));
    assert.throws(() => new Zip(archive([['a', Buffer.alloc(1001)]]), limits), refused('file is too large'));
    assert.throws(() => new Zip(archive([['a', Buffer.alloc(900)], ['b', Buffer.alloc(900)]]), limits), refused('files are too large'));
});
test('a ZIP bomb with a false size is stopped', async () => {
    const zip = new Zip(archive([['a', Buffer.alloc(200 * 1024 * 1024), { size: 1000 }]]));
    const before = process.memoryUsage().arrayBuffers;
    await assert.rejects(zip.read('a'), refused('file is larger than declared'));
    assert.ok(process.memoryUsage().arrayBuffers - before < 20 * 1024 * 1024);
    await assert.rejects(new Zip(archive([['a', 'abc', { size: 9 }]])).read('a'), refused('file is smaller than declared'));
});
test('damaged, encrypted and unusual archives', async () => {
    const good = archive([['a', 'hello hello hello']]);
    assert.throws(() => new Zip(new ArrayBuffer(0)), refused('not a ZIP archive'));
    assert.throws(() => new Zip(good.slice(0, -5)), refused('not a ZIP archive'));
    assert.throws(() => new Zip(archive([['a', 'x']], { count: 2 })), refused('damaged directory'));
    await assert.rejects(new Zip(archive([['a', 'x', { data: Buffer.from([255, 255, 255]) }]])).read('a'), refused('damaged file'));
    await assert.rejects(new Zip(archive([['a', 'x', { offset: 0xfffffff0 }]])).read('a'), refused('damaged file'));
    await assert.rejects(new Zip(archive([['a', 'x', { compressed: 0x7fffffff }]])).read('a'), refused('damaged file'));
    await assert.rejects(new Zip(archive([['a', 'x', { flags: 1 }]])).read('a'), refused('file is encrypted'));
    await assert.rejects(new Zip(archive([['a', 'x', { method: 14 }]])).read('a'), refused('unsupported compression'));
    // every shortened or changed archive ends in a ZipError or a normal result, never in another error
    for (let i = 0; i < good.byteLength; i++) {
        const bad = new Uint8Array(good.slice(0)); bad[i] ^= 0xff;
        try { const zip = new Zip(bad.buffer); for (const name of zip.entries.keys()) await zip.read(name); } catch (err) { assert.ok(err instanceof ZipError, `byte ${i}: ${err}`); }
    }
});
