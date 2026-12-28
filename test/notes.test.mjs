import assert from 'node:assert/strict';
import test from 'node:test';

import { locateText, modelLength, textFrom } from '../web/src/plugins/epubPlayer/model.js';
import { createId, cutText, NoteStore } from '../web/src/plugins/notes/store.js';

const p = text => ['p', {}, [text]];
const model = [['h1', {}, ['Eins']], '\n', p('Der  Leuchtturm\nsteht'), p('im Süden. Der Leuchtturm steht noch.')];

test('text from an offset', () => {
    assert.equal(textFrom(model, 0, 100), 'Eins Der Leuchtturm steht im Süden. Der Leuchtturm steht noch.');
    assert.equal(cutText(textFrom(model, 5, 10), 10), 'Der Leucht');
    assert.equal(textFrom(model, 9999, 10), '');
    // long white space does not hide the text behind it
    assert.equal(cutText(textFrom([p(`a${' '.repeat(5000)}b`), p('c')], 0, 10), 10), 'a b c');
});

test('a place is found again', () => {
    const quote = textFrom(model, 5, 12);
    assert.equal(locateText(model, 5, quote), 5);
    // text was added before it, the closest place wins
    const moved = [p('Neu und länger. '), ...model];
    assert.equal(locateText(moved, 5, quote), 21);
    const second = modelLength(model.slice(0, 3)) + 10;
    assert.equal(locateText(model, second, 'Der Leuchtturm steht'), second);
    assert.equal(locateText(model, second - 2, 'Der Leuchtturm steht'), second);
    assert.equal(locateText(model, 5, 'Hafen'), -1);
    // pictures only
    assert.equal(locateText([['img', { src: 'a' }, []]], 0, ''), 0);
    assert.equal(locateText(model, 99999, ''), -1);
});

test('a huge chapter does not take long', () => {
    const start = Date.now();
    const huge = [p('a '.repeat(1500000))];
    assert.equal(locateText(huge, 2000000, textFrom(huge, 2000000, 120)), 2000000);
    assert.ok(Date.now() - start < 6000, `${Date.now() - start} ms`);
});

test('no halves of characters', () => {
    assert.equal(cutText('ab😀', 3), 'ab');
    assert.equal(cutText('ab😀', 4), 'ab😀');
    assert.equal(cutText('\ude00ab', 5), 'ab');
});

test('ids without crypto.randomUUID', () => {
    assert.match(createId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(createId(), createId());
});

const answer = (status, body) => ({ status, json: () => Promise.resolve(body) });
const store = (...answers) => {
    const calls = [];
    const s = new NoteStore({ url: 'N', headers: { Authorization: 'x' } }, (url, options) => { calls.push({ url, ...options }); return Promise.resolve(answers.shift()); });
    return { s, calls };
};

test('entries are unknown until they were read', async () => {
    const { s } = store(answer(500, { error: 'damaged' }), answer(200, { entries: [{ id: 'a', revision: 1 }] }));
    await assert.rejects(s.load());
    assert.equal(s.entries, null);
    await s.load();
    assert.equal(s.entries.length, 1);
});

test('create and remove name the state they expect', async () => {
    const { s, calls } = store(answer(200, { entries: [] }), answer(200, { entry: { id: 'a', revision: 7 } }), answer(412, { entry: { id: 'a', revision: 8 } }), answer(200, {}));
    await s.load();
    const entry = await s.create({ type: 'bookmark', page: 1 });
    assert.equal(calls[1].headers['If-None-Match'], '*');
    assert.equal(calls[1].headers.Authorization, 'x');
    s.entries = [entry];
    assert.equal(await s.remove(entry), false);
    assert.equal(calls[2].headers['If-Match'], '"7"');
    assert.equal(s.entries[0].revision, 8);
    assert.equal(await s.remove(s.entries[0]), true);
    assert.deepEqual(s.entries, []);
});

test('a full book is told apart from other errors', async () => {
    const { s } = store(answer(413, { error: 'book-full' }), answer(413, null));
    await assert.rejects(s.create({}), err => err.isFull);
    await assert.rejects(s.create({}), err => !err.isFull);
});

const highlight = { id: 'a', revision: 3, created: 'x', modified: 'x', type: 'highlight', chapter: 1, offset: 5, end: 9, quote: 'abcd' };

test('changing a note names the revision and sends known fields only', async () => {
    const { s, calls } = store(answer(200, { entry: { ...highlight, revision: 4, text: 'neu' } }), answer(200, { entry: { ...highlight, revision: 5 } }));
    s.entries = [highlight];
    assert.equal(await s.update(highlight, 'neu'), true);
    assert.equal(calls[0].method, 'PUT');
    assert.equal(calls[0].headers['If-Match'], '"3"');
    assert.equal(calls[0].headers['If-None-Match'], undefined);
    assert.deepEqual(JSON.parse(calls[0].body), { type: 'highlight', chapter: 1, offset: 5, end: 9, quote: 'abcd', text: 'neu' });
    assert.equal(s.entries[0].text, 'neu');
    await s.update(s.entries[0], '');
    assert.equal('text' in JSON.parse(calls[1].body), false);
});

test('a note changed or removed elsewhere is not replaced', async () => {
    const { s } = store(answer(412, { error: 'conflict', entry: { ...highlight, revision: 8, text: 'dort' } }), answer(412, { error: 'conflict' }), answer(412, null));
    s.entries = [highlight];
    assert.equal(await s.update(highlight, 'hier'), false);
    assert.equal(s.entries[0].text, 'dort');
    assert.equal(await s.update(s.entries[0], 'hier'), false);
    assert.deepEqual(s.entries, []);
    // not an answer of the plugin, nothing is known about the entry
    s.entries = [highlight];
    await assert.rejects(s.update(highlight, 'hier'));
    assert.equal(s.entries.length, 1);
});

test('a second try with the same id does not create a second entry', async () => {
    const { s, calls } = store(answer(502, null), answer(412, { error: 'conflict', entry: highlight }));
    s.entries = [];
    await assert.rejects(s.create({ type: 'highlight' }, 'a'));
    assert.deepEqual(await s.create({ type: 'highlight' }, 'a'), highlight);
    assert.equal(calls[0].url, calls[1].url);
    assert.equal(s.entries.length, 1);
});
