// node --test test/speedText.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { itemsToText, sentenceStart, splitWord, textToWords, wordDuration } from '../web/src/plugins/pdfPlayer/speedText.js';

const lines = (...l) => itemsToText(l.map(str => ({ str, hasEOL: true })));

test('words divided at the end of a line', () => {
    assert.equal(lines('Die Zeit-', 'schrift liegt'), 'Die Zeitschrift liegt');
    assert.equal(lines('Zeit\u00ad', 'schrift'), 'Zeitschrift');
    assert.equal(lines('Vor-', 'und Nachteile'), 'Vor- und Nachteile');
    assert.equal(lines('Jellyfin-', 'Server'), 'Jellyfin-Server');
    assert.equal(lines('1990-', '1995'), '1990- 1995');
    assert.equal(lines('ein', '', 'Satz'), 'ein Satz');
});
test('items of one line are joined as they are', () => {
    assert.equal(itemsToText([{ str: 'Hel' }, { str: 'lo' }, { str: ' ' }, { str: 'you', hasEOL: true }, { type: 'beginMarkedContent' }]), 'Hello you');
});
test('decoration is left out, very long words are split', () => {
    assert.deepEqual(textToWords('Kapitel 1 ..... 5 • –'), ['Kapitel', '1', '5']);
    assert.deepEqual(textToWords('x'.repeat(95)).map(w => w.length), [45, 45, 5]);
    assert.deepEqual(textToWords('100 % & mehr'), ['100', '%', '&', 'mehr']);
    assert.deepEqual(textToWords(' '), []);
});
test('highlighted letter', () => {
    assert.deepEqual(splitWord('a'), ['', 'a', '']);
    assert.deepEqual(splitWord('„Lesen“'), ['„L', 'e', 'sen“']);
    assert.deepEqual(splitWord('Zeitschrift'), ['Zei', 't', 'schrift']);
    for (const w of ['I', 'so', '(1)', '—x', 'Donaudampfschifffahrt', '𝒳y']) assert.equal(splitWord(w).join(''), w);
});
test('sentences and pauses', () => {
    const words = 'Eins zwei. Drei vier „fünf.“ Sechs'.split(' ');
    assert.equal(sentenceStart(words, 1), 0);
    assert.equal(sentenceStart(words, 4), 2);
    assert.equal(sentenceStart(words, 5), 5);
    assert.equal(wordDuration('kurz', 300), 200);
    assert.equal(wordDuration('Ende.“', 300), 500);
    assert.ok(wordDuration('aber,', 300) > 200);
});

test('a text with 30000 lines is joined quickly', () => {
    const items = Array.from({ length: 30000 }, (_, i) => ({ str: `Zeile ${i} mit etwas mehr Text und einem Tren-`, hasEOL: true }));
    const start = performance.now();
    assert.ok(itemsToText(items).startsWith('Zeile 0 mit etwas mehr Text und einem Tren-Zeile 1'));
    assert.ok(performance.now() - start < 2000);
});
