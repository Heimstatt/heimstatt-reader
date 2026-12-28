import assert from 'node:assert/strict';
import test from 'node:test';

import { findMatches, foldQuery, locateRange, locateText, modelLength, modelToText, offsetOfId, textFrom, trimRange } from '../web/src/plugins/epubPlayer/model.js';

const model = [['h1', {}, ['Über\n uns']], '\n', ['p', {}, ['Ein ', ['em', { id: 'x' }, ['Leucht\u00adturm']], ' im  Süden.']], ['p', {}, ['Ende', ['ruby', {}, ['字', ['rt', {}, ['ji']]]]]]];
const flat = nodes => nodes.map(n => (typeof n === 'string' ? n : flat(n[2]))).join('');
const found = query => findMatches(model, foldQuery(query), 10).matches.map(({ start, end }) => flat(model).slice(start, end));

test('text for speed reading, one line for each block', () => {
    assert.equal(modelToText(model), 'Über uns\nEin Leucht\u00adturm im Süden.\nEnde字');
    assert.equal(modelToText(model, 0), '');
    assert.equal(modelToText(model, 4), 'Über');
    assert.equal(modelToText(model, modelLength(model)), modelToText(model));
});

test('matches are offsets into the original text', () => {
    assert.deepEqual(found('LEUCHTTURM'), ['Leucht\u00adturm']);
    assert.deepEqual(found('uber uns'), ['Über\n uns']);
    assert.deepEqual(found('turm im suden'), ['turm im  Süden']);
    assert.deepEqual(found('uns ein'), [], 'not across blocks');
    assert.deepEqual(found('.*'), []);
    assert.deepEqual(found('  '), []);
    assert.equal(findMatches([['p', {}, ['aaaaaa']]], 'a', 4).matches.length, 4);
    assert.equal(findMatches([['p', {}, [' ']]], 'a', 4).hasText, false);
});

test('Hangul, ligatures and surrogate pairs are kept', () => {
    const text = '한국어 İstanbul 😀 ﬁn';
    for (const query of ['한국어', '😀', 'ﬁn', 'stanbul']) assert.equal(findMatches([['p', {}, [text]]], foldQuery(query), 5).matches.length, 1, query);
});

test('a chapter with three million characters is searched quickly', () => {
    const large = Array.from({ length: 30000 }, (_, i) => ['p', {}, [`Absatz ${i}. ${'Der Fluss zieht ruhig durch das Tal. '.repeat(3)}`]]);
    const start = performance.now();
    assert.equal(findMatches(large, 'tal', 5000).matches.length, 5000);
    assert.ok(performance.now() - start < 3000);
});

test('offset of an id', () => {
    assert.equal(offsetOfId(model, 'x'), 'Über\n uns\nEin '.length);
    assert.equal(offsetOfId(model, 'y'), -1);
});

test('a selection becomes a highlight without white space at its ends', () => {
    const all = flat(model);
    const start = all.indexOf(' im  Süden');
    const range = trimRange(model, start, start + 10);
    assert.equal(all.slice(range.start, range.end), 'im  Süden');
    assert.equal(textFrom(model, range.start, 1000, range.end), 'im Süden');
    assert.equal(textFrom(model, range.start, 4, range.end).slice(0, 4), 'im S');
    assert.equal(trimRange(model, start, start + 1), null);
    assert.equal(trimRange(model, 5, 5), null);
    assert.deepEqual(trimRange(model, 0, modelLength(model)), { start: 0, end: modelLength(model) });
    assert.equal(textFrom(model, 0, 1000, modelLength(model)), 'Über uns Ein Leucht\u00adturm im Süden. Ende字ji');
});

test('a highlight is found again', () => {
    const text = [['p', {}, ['Eins zwei. ']], ['p', {}, ['Eins  zwei. Drei vier fünf.']]];
    const all = flat(text);
    const slice = entry => { const range = locateRange(text, entry); return range && [range.start, all.slice(range.start, range.end)]; };
    assert.deepEqual(slice({ offset: 0, end: 9, quote: 'Eins zwei' }), [0, 'Eins zwei']);
    // moved, the closest one counts
    assert.deepEqual(slice({ offset: 8, end: 17, quote: 'Eins zwei' }), [11, 'Eins  zwei']);
    // the quote is only the beginning
    assert.deepEqual(slice({ offset: 20, end: 34, quote: 'Drei' }), [23, 'Drei vier fünf']);
    assert.deepEqual(slice({ offset: 23, end: 999, quote: 'Drei' }), [23, 'Drei vier fünf.']);
    assert.equal(slice({ offset: 0, end: 9, quote: 'Sechs' }), null);
    assert.equal(slice({ offset: 0, end: 9, quote: ' ' }), null);
    assert.equal(locateText(text, 12, 'Eins zwei'), 11);
});

test('many highlights in a very long chapter are found fast', () => {
    const long = [['p', {}, ['Der Fluss zieht ruhig. '.repeat(130000)]]];
    const started = Date.now();
    for (let i = 0; i < 2000; i++) assert.equal(locateRange(long, { offset: i * 46, end: (i * 46) + 9, quote: 'Der Fluss' }).start, i * 46);
    assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
});
