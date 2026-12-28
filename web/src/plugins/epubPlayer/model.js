// Turns a chapter into plain data: text, or [tag, attributes, children] with allowed tags and attributes only.
// The reader builds the page from this data, markup of the book itself is never inserted anywhere.

export const KEPT = new Set(('p h1 h2 h3 h4 h5 h6 blockquote ul ol li dl dt dd em strong i b u s sub sup small code pre br hr span div ' +
    'figure figcaption table thead tbody tfoot tr td th caption q cite abbr dfn ruby rt rp').split(' '));
const RENAMED = { section: 'div', article: 'div', aside: 'div', header: 'div', footer: 'div', main: 'div', nav: 'div', address: 'div', center: 'div', del: 's', strike: 's', ins: 'u', tt: 'code', kbd: 'code', samp: 'code', var: 'i' };
// left out with everything in them, unknown elements only lose their tag
const DROPPED = new Set(('script style template math object embed applet iframe frame frameset noframes audio video canvas form input button select ' +
    'textarea noscript head title link meta base portal dialog').split(' '));
const MAX_DEPTH = 256;
const MAX_NODES = 300000;
const MAX_TEXT = 8 * 1024 * 1024;

export class BookError extends Error {
    constructor(message) {
        super(message);
        this.name = 'BookError';
    }
}

/** Path of a reference inside of the book, null for everything that is not a file of the book. */
export function resolvePath(base, href) {
    if (/^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(href)) return null;
    let path;
    try {
        path = decodeURIComponent(href.split(/[?#]/)[0]);
    } catch {
        return null;
    }
    if (!path) return base;

    const parts = base.split('/').slice(0, -1);
    for (const part of path.split('/')) {
        if (part === '..') {
            if (!parts.length) return null;
            parts.pop();
        } else if (part && part !== '.') {
            parts.push(part);
        }
    }
    return parts.join('/') || null;
}

/** Links to the web are only offered for these schemes, anything else in a book is not a link. */
export function externalUrl(href) {
    if (!/^(?:https?|mailto):/i.test(href)) return null;
    try {
        const url = new URL(href);
        return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

function fragment(href) {
    const at = href.indexOf('#');
    if (at < 0) return '';
    try {
        return decodeURIComponent(href.slice(at + 1));
    } catch {
        return '';
    }
}

const clean = value => (value || '').trim();
const number = value => (/^\d{1,3}$/.test(clean(value)) ? parseInt(value, 10) : 0);

function getAttributes(tag, element) {
    const attributes = {};
    if (element.id) attributes.id = element.id.slice(0, 500);
    const dir = clean(element.getAttribute('dir')).toLowerCase();
    if (dir === 'rtl' || dir === 'ltr') attributes.dir = dir;
    const lang = clean(element.getAttribute('lang') || element.getAttribute('xml:lang'));
    if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(lang)) attributes.lang = lang;

    if (tag === 'td' || tag === 'th') {
        for (const name of ['colspan', 'rowspan']) {
            const span = number(element.getAttribute(name));
            if (span > 1) attributes[name] = span;
        }
    } else if (tag === 'ol') {
        const start = number(element.getAttribute('start'));
        if (start) attributes.start = start;
    }
    return attributes;
}

export function buildModel(root, base) {
    let nodes = 0;
    let length = 0;

    const image = (href, alt) => {
        const src = resolvePath(base, clean(href));
        if (!src || src === base) return alt ? [alt] : [];
        return [['img', { src, alt: alt.slice(0, 2000) }, []]];
    };

    const convert = (node, depth) => {
        if (++nodes > MAX_NODES) throw new BookError('chapter is too large');

        if (node.nodeType === 3 || node.nodeType === 4) {
            length += node.data.length;
            if (length > MAX_TEXT) throw new BookError('chapter is too large');
            return node.data ? [node.data] : [];
        }
        if (node.nodeType !== 1) return [];
        if (depth > MAX_DEPTH) throw new BookError('chapter is nested too deeply');

        const name = node.localName.toLowerCase();
        if (DROPPED.has(name)) return [];
        if (name === 'img') return image(node.getAttribute('src'), clean(node.getAttribute('alt')));
        if (name === 'svg') {
            // covers are often a bitmap in an SVG frame, the drawing itself is not shown
            return Array.from(node.getElementsByTagNameNS('*', 'image')).slice(0, 50).flatMap(e =>
                image(e.getAttribute('href') || e.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || e.getAttribute('xlink:href'), ''));
        }

        const children = [];
        for (const child of node.childNodes) {
            for (const converted of convert(child, depth + 1)) children.push(converted);
        }

        if (name === 'a') {
            const attributes = getAttributes('a', node);
            const href = clean(node.getAttribute('href'));
            const url = externalUrl(href);
            const path = href && !url ? resolvePath(base, href) : null;
            if (url) attributes.url = url;
            else if (path) attributes.to = [path, fragment(href)];
            // targets of links stay as well
            return attributes.url || attributes.to || attributes.id ? [['a', attributes, children]] : children;
        }

        const tag = Object.hasOwn(RENAMED, name) ? RENAMED[name] : name;
        return KEPT.has(tag) ? [[tag, getAttributes(tag, node), children]] : children;
    };

    return Array.from(root.childNodes).flatMap(node => convert(node, 0));
}

const BLOCKS = new Set('p h1 h2 h3 h4 h5 h6 blockquote ul ol li dl dt dd pre br hr div figure figcaption table tr td th caption'.split(' '));

/**
 * Text of a chapter for speed reading, one line for each block.
 * With a limit only the text before this offset, offsets count the characters of all strings in the model.
 */
export function modelToText(model, limit = Infinity) {
    let text = '';
    let offset = 0;
    const visit = (node, hidden) => {
        if (offset >= limit) return;
        if (typeof node === 'string') {
            if (!hidden) text += node.slice(0, limit - offset).replace(/\s+/g, ' ');
            offset += node.length;
            return;
        }
        const [tag, , children] = node;
        const isBlock = BLOCKS.has(tag);
        if (isBlock) text += '\n';
        // readings above the characters would repeat the word
        for (const child of children) visit(child, hidden || tag === 'rt' || tag === 'rp');
        if (isBlock) text += '\n';
    };
    for (const node of model) visit(node, false);
    return text.replace(/ *\n[ \n]*/g, '\n').trim();
}

export function modelLength(model) {
    return model.reduce((sum, node) => sum + (typeof node === 'string' ? node.length : modelLength(node[2])), 0);
}

/** Offset of the element with this id, or -1. */
export function offsetOfId(model, id) {
    let offset = 0;
    const visit = node => {
        if (typeof node === 'string') {
            offset += node.length;
            return false;
        }
        return node[1].id === id || node[2].some(visit);
    };
    return model.some(visit) ? offset : -1;
}

/** Readable text from an offset on, one space between blocks. */
export function textFrom(model, start, max, end = Infinity) {
    let text = '';
    let offset = 0;
    const add = part => {
        text += text.endsWith(' ') ? part.trimStart() : part;
    };
    const visit = node => {
        if (text.length > max || offset >= end) return;
        if (typeof node === 'string') {
            const from = Math.max(start - offset, 0);
            const to = Math.min(node.length, end - offset);
            for (let i = from; i < to && text.length <= max; i += max) add(node.slice(i, Math.min(i + max, to)).replace(/\s+/g, ' '));
            offset += node.length;
            return;
        }
        if (BLOCKS.has(node[0]) && text) add(' ');
        node[2].forEach(visit);
    };
    model.forEach(visit);
    return text.replace(/\s+/g, ' ').trim();
}

const compactTexts = new WeakMap();

/** Text of a chapter without white space, and for each of its characters the offset it comes from. */
function compactText(model) {
    const known = compactTexts.get(model);
    if (known) return known;
    const parts = [];
    const offsets = [];
    let at = 0;
    const visit = node => {
        if (typeof node !== 'string') {
            node[2].forEach(visit);
            return;
        }
        for (let i = 0; i < node.length; i++) {
            if (/\s/.test(node[i])) continue;
            parts.push(node[i]);
            offsets.push(at + i);
        }
        at += node.length;
    };
    model.forEach(visit);
    const result = { text: parts.join(''), offsets };
    compactTexts.set(model, result);
    return result;
}

/** Index of the first offset that is not before the given one. */
function indexOfOffset(offsets, offset) {
    let low = 0;
    let high = offsets.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (offsets[middle] >= offset) high = middle;
        else low = middle + 1;
    }
    return low;
}

/** The range without white space at its ends, or null if there is nothing else. */
export function trimRange(model, start, end) {
    const { offsets } = compactText(model);
    const first = indexOfOffset(offsets, start);
    const last = indexOfOffset(offsets, end) - 1;
    return last < first ? null : { start: offsets[first], end: offsets[last] + 1 };
}

/** Index of the wanted text closest to the offset, or -1. */
function findCompact({ text, offsets }, offset, wanted) {
    const expected = indexOfOffset(offsets, offset);
    if (text.startsWith(wanted, expected)) return expected;
    let best = -1;
    for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + 1)) {
        if (best >= 0 && Math.abs(offsets[i] - offset) >= Math.abs(offsets[best] - offset)) break;
        best = i;
    }
    return best;
}

/**
 * Find a text again that was at this offset. Another edition of the book, or another version of this reader, may have
 * moved it: the closest place with the same text is used. White space is not compared.
 * @returns {number} the offset, or -1 if the chapter does not contain the text
 */
export function locateText(model, offset, text) {
    const wanted = text.replace(/\s+/g, '');
    if (!wanted) return offset <= modelLength(model) ? offset : -1;
    const compact = compactText(model);
    const index = findCompact(compact, offset, wanted);
    return index < 0 ? -1 : compact.offsets[index];
}

/** Find a highlight again, see locateText. Its quote may be only the beginning of a long one. */
export function locateRange(model, { offset, end, quote }) {
    const wanted = (quote || '').replace(/\s+/g, '');
    const compact = compactText(model);
    const index = wanted ? findCompact(compact, offset, wanted) : -1;
    if (index < 0) return null;
    const start = compact.offsets[index];
    const quoteEnd = compact.offsets[index + wanted.length - 1] + 1;
    // moved text keeps its length, never less than the quote
    return { start, end: Math.max(quoteEnd, Math.min(start + end - offset, modelLength(model))) };
}

export function modelImages(model, found = new Set()) {
    for (const node of model) {
        if (typeof node === 'string') continue;
        if (node[0] === 'img') found.add(node[1].src);
        modelImages(node[2], found);
    }
    return found;
}

/** One character as it is compared by the search: lower case, without accents. */
function foldCharacter(char) {
    const code = char.charCodeAt(0);
    // ASCII letters, digits and signs, most of the text
    if (code > 32 && code < 127) return code > 64 && code < 91 ? char.toLowerCase() : char;
    if (/\s/.test(char)) return ' ';
    if (char === '\u00ad' || /\p{M}/u.test(char)) return '';
    const parts = char.normalize('NFD');
    const base = (/^.\p{M}+$/u.test(parts) ? parts[0] : char).toLowerCase();
    return base.length === 1 ? base : char;
}

/** Text of a chapter for the search, and for each of its characters the offset it comes from. */
export function searchableText(model) {
    // collected in parts, looking at the end of a growing string is slow
    const parts = [];
    const offsets = [];
    let last = '\n';
    let offset = 0;
    const add = (char, at) => {
        // one space for any white space, a line break between blocks
        if (char === ' ' && (last === ' ' || last === '\n')) return;
        last = char;
        parts.push(char);
        offsets.push(at);
    };
    const visit = node => {
        if (typeof node === 'string') {
            for (let i = 0; i < node.length; i++) {
                const char = foldCharacter(node[i]);
                if (char) add(char, offset + i);
            }
            offset += node.length;
            return;
        }
        const isBlock = BLOCKS.has(node[0]);
        if (isBlock) add('\n', offset);
        node[2].forEach(visit);
        if (isBlock) add('\n', offset);
    };
    model.forEach(visit);
    return { text: parts.join(''), offsets };
}

export function foldQuery(query) {
    return Array.from({ length: query.length }, (_, i) => foldCharacter(query[i])).join('').replace(/ +/g, ' ').trim();
}

/** Places of a folded query as offsets into the chapter. */
export function findMatches(model, query, max) {
    const { text, offsets } = searchableText(model);
    const matches = [];
    for (let at = text.indexOf(query); query && at >= 0 && matches.length < max; at = text.indexOf(query, at + query.length)) {
        matches.push({ start: offsets[at], end: offsets[at + query.length - 1] + 1 });
    }
    return { matches, hasText: /\S/.test(text) };
}
