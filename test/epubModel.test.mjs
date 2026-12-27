import assert from 'node:assert/strict';
import test from 'node:test';

import { findMatches, foldQuery, modelLength, modelToText, offsetOfId } from '../web/src/plugins/epubPlayer/model.js';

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
