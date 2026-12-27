// Turns the text of a PDF page into the words shown by the speed reader. No DOM, tested in test/speedText.test.mjs.

const SENTENCE_END = /[.!?…]["'”’“»«)\]]*$/;
const CLAUSE_END = /[,;:–—]["'”’“»«)\]]*$/;
// "Vor- und Nachteile": the hyphen before these words belongs to the text and not to a line break
const AFTER_HYPHEN = /^(?:und|oder|bzw|sowie|bis|and|or|to)\b/;
const MAX_WORD = 45;

/** Join the text items of pdf.js, words divided at the end of a line are put together again. */
export function itemsToText(items) {
    const lines = [[]];
    for (const { str, hasEOL } of items) {
        if (typeof str !== 'string') continue;
        lines[lines.length - 1].push(str);
        if (hasEOL) lines.push([]);
    }

    // collected in parts, looking at the end of a growing string is slow
    const parts = [];
    let last = '';
    for (const line of lines.map(l => l.join('').trim()).filter(Boolean)) {
        const isHyphen = /\p{L}[-‐]$/u.test(last);
        if (last.endsWith('\u00ad') || (isHyphen && /^\p{Ll}/u.test(line) && !AFTER_HYPHEN.test(line))) {
            parts[parts.length - 1] = parts[parts.length - 1].slice(0, -1);
        } else if (last && !(isHyphen && /^\p{Lu}/u.test(line))) {
            // "Jellyfin-\nServer" keeps its hyphen, "Vor-\nund" also needs the space
            parts.push(' ');
        }
        parts.push(line);
        last = line;
    }

    return parts.join('').replaceAll('\u00ad', '');
}

export function textToWords(text) {
    const words = [];
    for (const word of text.split(/\s+/)) {
        // bullets, dashes and the leaders of a table of contents are not worth a stop, signs like % and & are
        if (/^[.…·•▪■●_*|\-–—]*$/u.test(word)) continue;

        const chars = Array.from(word);
        for (let i = 0; i < chars.length; i += MAX_WORD) {
            words.push(chars.slice(i, i + MAX_WORD).join(''));
        }
    }
    return words;
}

export const isSentenceEnd = word => SENTENCE_END.test(word);

/** Index of the first word of the sentence the given word belongs to. */
export function sentenceStart(words, index) {
    let start = Math.min(index, words.length - 1);
    while (start > 0 && !isSentenceEnd(words[start - 1])) start--;
    return Math.max(start, 0);
}

/** Split a word around the letter the eye rests on, a little left of its middle. */
export function splitWord(word) {
    const chars = Array.from(word);
    const first = Math.max(chars.findIndex(c => /[\p{L}\p{N}]/u.test(c)), 0);
    let last = chars.length - 1;
    while (last > first && !/[\p{L}\p{N}]/u.test(chars[last])) last--;

    const length = last - first + 1;
    let offset = 4;
    if (length <= 1) offset = 0;
    else if (length <= 5) offset = 1;
    else if (length <= 9) offset = 2;
    else if (length <= 13) offset = 3;

    const pivot = first + offset;
    return [chars.slice(0, pivot).join(''), chars[pivot] ?? '', chars.slice(pivot + 1).join('')];
}

/** Milliseconds a word is shown, longer at the end of a sentence and for long words. */
export function wordDuration(word, wpm) {
    let factor = 1;
    if (isSentenceEnd(word)) factor = 2.5;
    else if (CLAUSE_END.test(word)) factor = 1.6;
    if (word.length > 9) factor += 0.4;
    return 60000 / wpm * factor;
}
